const express = require('express');
const ExcelJS = require('exceljs');
const JSZip = require('jszip');
const path = require('path');
const fs = require('fs');
const { createSessions } = require('./lib/session');
const { cellValue, computeDia } = require('./lib/report');
const { renderReport } = require('./lib/pdf');

const port = process.env.PORT || 3001;

const { APP_USER, APP_PASSWORD, SESSION_SECRET, PUBLIC_ORIGIN } = process.env;
if (!APP_USER || !APP_PASSWORD || !SESSION_SECRET || SESSION_SECRET.length < 32) {
	console.error('Нужны APP_USER, APP_PASSWORD и SESSION_SECRET (не короче 32 символов)');
	process.exit(1);
}

const dataDir = process.env.DATA_DIR || path.join(__dirname, 'data');
const diaFile = path.join(dataDir, 'dia.json');
const repFile = path.join(dataDir, 'rep.json');
const uploadFile = path.join(dataDir, 'upload.xlsx');
const uploadMetaFile = path.join(dataDir, 'upload.json');

fs.mkdirSync(dataDir, { recursive: true });
for (const file of [diaFile, repFile]) {
	if (!fs.existsSync(file)) fs.copyFileSync(path.join(__dirname, 'defaults', path.basename(file)), file);
}

const sessions = createSessions({
	user: APP_USER,
	password: APP_PASSWORD,
	secret: SESSION_SECRET,
	secure: process.env.COOKIE_SECURE !== 'false',
	revokeFile: path.join(dataDir, 'session.json'),
});

// Нет файла — значение по умолчанию; битый файл — ошибка, а не пустой список, который потом сохранится
const readJson = (file, fallback) => {
	try {
		return JSON.parse(fs.readFileSync(file, 'utf8'));
	} catch (e) {
		if (e.code === 'ENOENT') return fallback;
		throw e;
	}
};

const writeAtomic = (file, data) => {
	fs.writeFileSync(file + '.tmp', data);
	fs.renameSync(file + '.tmp', file);
};

// Книга Excel разбирается один раз и живёт в памяти, пока файл не заменят;
// параллельные запросы ждут одну и ту же загрузку
let workbookCache = { mtimeMs: 0, workbook: null };
let loading = null;
const loadWorkbook = async () => {
	let stat;
	try {
		stat = fs.statSync(uploadFile);
	} catch (e) {
		return null;
	}
	if (workbookCache.mtimeMs === stat.mtimeMs) return workbookCache.workbook;
	if (loading && loading.mtimeMs === stat.mtimeMs) return loading.promise;
	const promise = (async () => {
		const workbook = new ExcelJS.Workbook();
		await workbook.xlsx.readFile(uploadFile);
		workbookCache = { mtimeMs: stat.mtimeMs, workbook };
		return workbook;
	})().finally(() => {
		if (loading && loading.promise === promise) loading = null;
	});
	loading = { mtimeMs: stat.mtimeMs, promise };
	return promise;
};

// PDF собираются по одному; больше трёх в очереди — «занято», чтобы не упереться в лимит памяти
let pdfChain = Promise.resolve(), pdfWaiting = 0;
const serialPdf = (fn) => {
	if (pdfWaiting >= 3) return Promise.reject(Object.assign(new Error('busy'), { busy: true }));
	pdfWaiting++;
	const job = pdfChain.then(fn).finally(() => pdfWaiting--);
	pdfChain = job.catch(() => {});
	return job;
};

// xlsx — это zip: размеры после распаковки видны в оглавлении архива до самой распаковки
const MAX_XLSX_BYTES = 5 * 1024 * 1024;
const MAX_UNZIPPED_BYTES = 50 * 1024 * 1024;
const MAX_ENTRY_BYTES = 30 * 1024 * 1024;
const checkZipSizes = async (buffer) => {
	const zip = await JSZip.loadAsync(buffer);
	let total = 0;
	for (const entry of Object.values(zip.files)) {
		const size = (entry._data && entry._data.uncompressedSize) || 0;
		if (size > MAX_ENTRY_BYTES) return false;
		total += size;
	}
	return total <= MAX_UNZIPPED_BYTES;
};

const excelInfo = () => (fs.existsSync(uploadFile) ? readJson(uploadMetaFile, { name: 'upload.xlsx', uploadedAt: null }) : null);

const preview = async () => {
	const workbook = await loadWorkbook();
	if (!workbook) return null;
	const rep = readJson(repFile, {});
	const mark = cellValue(workbook, rep.markPage, rep.markCol, rep.markRow);
	return {
		mark: mark == null ? null : String(mark),
		rows: readJson(diaFile, []).map((dia) => {
			const { status, statusText, display } = computeDia(dia, workbook);
			return { status, statusText, display };
		}),
	};
};

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const fail = (res, status, message) => res.status(status).json({ message });

const REP_FIELDS = ['number', 'date', 'zakaz4ik', 'obem', 'dateOtb', 'dataAnalize', 'mark', 'markPage', 'markCol', 'markRow', 'pribor'];
const DIA_FIELDS = ['name', 'page', 'col', 'row', 'factor', 'unit', 'min', 'max', 'ocean', 'margin'];
const pick = (obj, fields) => Object.fromEntries(fields.map((f) => [f, obj[f] == null ? '' : String(obj[f]).slice(0, 500)]));

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', false);
// /API/login и /api/login/ не должны считаться входом: fail2ban ищет точный путь
app.set('case sensitive routing', true);
app.set('strict routing', true);

// ok, только если данные читаются и в папку можно писать — иначе сохранение сломано, хотя процесс жив
app.get('/healthz', (req, res) => {
	try {
		fs.accessSync(dataDir, fs.constants.R_OK | fs.constants.W_OK);
		JSON.parse(fs.readFileSync(diaFile, 'utf8'));
		JSON.parse(fs.readFileSync(repFile, 'utf8'));
		res.type('text/plain').send('ok');
	} catch (e) {
		console.error('healthz', e.message);
		res.status(503).type('text/plain').send('data unavailable');
	}
});
// без долгого кэша: после выкладки браузер сразу берёт новые app.js/app.css (ETag даёт 304)
app.use('/assets', express.static(path.join(__dirname, 'public'), { maxAge: 0 }));

const page = (name) => path.join(__dirname, 'views', name);
app.get('/login', (req, res) => (sessions.fromRequest(req) ? res.redirect('/') : res.sendFile(page('login.html'))));
app.get('/', (req, res) => (sessions.fromRequest(req) ? res.sendFile(page('index.html')) : res.redirect('/login')));

// Изменяющие запросы — только со своей страницы: cookie SameSite=Strict, JSON/xlsx вместо форм
// (браузер не пошлёт их с чужого сайта без preflight) и точная проверка Origin
const sameOrigin = (req, origin) => {
	if (PUBLIC_ORIGIN) return origin === PUBLIC_ORIGIN;
	try {
		return new URL(origin).host === req.get('host');
	} catch (e) {
		return false;
	}
};
app.use('/api', (req, res, next) => {
	if (req.method === 'GET') return next();
	const origin = req.get('origin');
	if (origin && !sameOrigin(req, origin)) return fail(res, 403, 'Запрос с чужого сайта');
	next();
});

app.post('/api/login', express.json({ limit: '10kb' }), async (req, res) => {
	const { user, password } = isObject(req.body) ? req.body : {};
	if (typeof user !== 'string' || typeof password !== 'string' || !sessions.checkCredentials(user, password)) {
		await new Promise((r) => setTimeout(r, 400));
		return fail(res, 401, 'Неверный логин или пароль');
	}
	sessions.setCookie(res);
	res.status(204).end();
});

// Выход завершает все сессии: пользователь один, «выйти везде» — ожидаемое поведение
app.post('/api/logout', (req, res, next) => {
	try {
		if (sessions.fromRequest(req)) sessions.revokeAll();
		sessions.clearCookie(res);
		res.status(204).end();
	} catch (e) {
		next(e);
	}
});

app.use('/api', (req, res, next) => (sessions.fromRequest(req) ? next() : fail(res, 401, 'Сессия закончилась, войдите снова')));

app.get('/api/state', async (req, res, next) => {
	try {
		res.json({ rep: readJson(repFile, {}), arrDiagram: readJson(diaFile, []), excel: excelInfo(), preview: await preview() });
	} catch (e) {
		next(e);
	}
});

app.put('/api/settings', express.json({ limit: '1mb' }), async (req, res, next) => {
	const { rep, arrDiagram } = isObject(req.body) ? req.body : {};
	if (!isObject(rep) || !Array.isArray(arrDiagram) || arrDiagram.length > 500 || !arrDiagram.every(isObject)) {
		return fail(res, 400, 'Неверный формат настроек');
	}
	try {
		writeAtomic(repFile, JSON.stringify(pick(rep, REP_FIELDS), null, 2));
		writeAtomic(diaFile, JSON.stringify(arrDiagram.map((d) => pick(d, DIA_FIELDS)), null, 2));
		res.json({ preview: await preview() });
	} catch (e) {
		next(e);
	}
});

const XLSX_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
app.put('/api/excel', express.raw({ type: XLSX_TYPE, limit: MAX_XLSX_BYTES }), async (req, res, next) => {
	const body = req.body;
	if (!Buffer.isBuffer(body) || body.subarray(0, 2).toString() !== 'PK') return fail(res, 400, 'Нужен файл Excel в формате .xlsx');
	let workbook;
	try {
		if (!(await checkZipSizes(body))) return fail(res, 400, 'Файл слишком большой после распаковки. Удалите из книги картинки и лишние листы');
		workbook = new ExcelJS.Workbook();
		await workbook.xlsx.load(body);
	} catch (e) {
		return fail(res, 400, 'Не получилось прочитать файл. Сохраните его в Excel как .xlsx и загрузите снова');
	}
	try {
		let name = 'upload.xlsx';
		try {
			name = decodeURIComponent(req.get('x-file-name') || name).replace(/[\p{Cc}\p{Cf}]/gu, '').slice(0, 200) || name;
		} catch (e) {}
		writeAtomic(uploadFile, body);
		writeAtomic(uploadMetaFile, JSON.stringify({ name, uploadedAt: new Date().toISOString() }));
		// уже разобранная книга сразу идёт в кэш, второй раз файл не читаем
		workbookCache = { mtimeMs: fs.statSync(uploadFile).mtimeMs, workbook };
		res.json({ excel: excelInfo(), preview: await preview() });
	} catch (e) {
		next(e);
	}
});

app.get('/api/pdf', async (req, res, next) => {
	try {
		const workbook = await loadWorkbook();
		if (!workbook) return res.status(409).type('text/plain; charset=utf-8').send('Сначала загрузите Excel-файл.');
		const rep = readJson(repFile, {});
		const mark = cellValue(workbook, rep.markPage, rep.markCol, rep.markRow);
		const pdf = await serialPdf(() => renderReport({ arrDia: readJson(diaFile, []), rep: { ...rep, mark: mark ?? '' }, workbook }));
		const name = `Отчет ${rep.number || ''}`.trim().replace(/[\\/:*?"<>|]/g, '_') + '.pdf';
		res.type('application/pdf')
			.set('Cache-Control', 'no-store')
			.set('Content-Disposition', `inline; filename="report.pdf"; filename*=UTF-8''${encodeURIComponent(name)}`)
			.send(pdf);
	} catch (e) {
		if (e.busy) return res.status(503).type('text/plain; charset=utf-8').send('Сейчас собираются другие отчёты. Обновите страницу через минуту.');
		next(e);
	}
});

app.use('/api', (req, res) => fail(res, 404, 'Нет такого адреса'));

app.use((err, req, res, next) => {
	if (err.type === 'entity.too.large') return fail(res, 413, req.path === '/api/excel' ? 'Файл больше 5 МБ' : 'Слишком большой запрос');
	if (err.type === 'entity.parse.failed') return fail(res, 400, 'Неверный JSON');
	console.error(err);
	fail(res, 500, 'Ошибка на сервере, попробуйте ещё раз');
});

app.listen(port, () => console.log('Working on', port));
