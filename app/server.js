const express = require('express');
const ExcelJS = require('exceljs');
const JSZip = require('jszip');
const path = require('path');
const fs = require('fs');
const { createSessions } = require('./lib/session');
const { startList, switcher } = require('./lib/apps');
const { openStore, ConflictError } = require('./lib/db');
const {
	buildSamples, findSamples, findSample, withEdits, sampleValues, pairPrevious, columnLabels, labelChanges, sampleReport, toEdit, reportYear,
} = require('./lib/samples');
const { renderReport, renderReports, DEFAULT_HEADER, DEFAULT_TITLE } = require('./lib/pdf');

const port = process.env.PORT || 3001;

const { APP_USER, APP_PASSWORD, SESSION_SECRET, PUBLIC_ORIGIN } = process.env;
if (!APP_USER || !APP_PASSWORD || !SESSION_SECRET || SESSION_SECRET.length < 32) {
	console.error('Нужны APP_USER, APP_PASSWORD и SESSION_SECRET (не короче 32 символов)');
	process.exit(1);
}

const envNumber = (name, fallback) => {
	const v = Number(process.env[name] ?? fallback);
	return Number.isFinite(v) && v >= 0 ? v : fallback;
};
const history = { keepDays: envNumber('HISTORY_KEEP_DAYS', 365), keepMb: envNumber('HISTORY_KEEP_MB', 50) };

const dataDir = process.env.DATA_DIR || path.join(__dirname, 'data');
fs.mkdirSync(dataDir, { recursive: true });

let store;
try {
	store = openStore({ dataDir, defaultsDir: path.join(__dirname, 'defaults') });
	const removed = store.prune(history);
	if (removed) console.log('Автоочистка: удалено загрузок', removed);
} catch (e) {
	console.error('Хранилище недоступно:', e.message);
	process.exit(1);
}

const sessions = createSessions({
	user: APP_USER,
	password: APP_PASSWORD,
	secret: SESSION_SECRET,
	secure: process.env.COOKIE_SECURE !== 'false',
	revokeFile: path.join(dataDir, 'session.json'),
});

// Разобранные книги Excel держим для двух последних загрузок (~11 МБ кучи на книгу);
// параллельные запросы к одной загрузке ждут одно и то же чтение
const WORKBOOK_CACHE = 2;
const workbooks = new Map();
const cacheWorkbook = (id, promise) => {
	workbooks.delete(id);
	workbooks.set(id, promise);
	while (workbooks.size > WORKBOOK_CACHE) workbooks.delete(workbooks.keys().next().value);
	return promise;
};
const loadWorkbook = (id) => {
	if (workbooks.has(id)) return cacheWorkbook(id, workbooks.get(id));
	const promise = (async () => {
		const workbook = new ExcelJS.Workbook();
		await workbook.xlsx.load(store.getUploadXlsx(id));
		return workbook;
	})();
	promise.catch(() => workbooks.delete(id));
	return cacheWorkbook(id, promise);
};
const forgetDeletedWorkbooks = () => {
	for (const id of workbooks.keys()) if (!store.getUploadMeta(id)) workbooks.delete(id);
};

// Число проб для списка загрузок — по собственным настройкам загрузки, а не по переключателю
// «текущие»; считается там, где книга уже прочитана
const countSamples = (id, workbook) => {
	const deleted = store.getDeleted(id);
	const count = findSamples(workbook, store.settingsFor(id).common).samples.filter((s) => deleted.get(s.row) !== s.mark).length;
	store.setSampleCount(id, count);
	return count;
};

// PDF собираются по одному; больше трёх в очереди — «занято», чтобы не упереться в лимит памяти.
// Выгрузка всех проб — одна задача, и одновременно идёт только одна
let pdfChain = Promise.resolve(), pdfWaiting = 0, batchRunning = false;
const busy = () => Object.assign(new Error('busy'), { busy: true });
const serialPdf = (fn) => {
	if (pdfWaiting >= 3) return Promise.reject(busy());
	pdfWaiting++;
	const job = pdfChain.then(fn).finally(() => pdfWaiting--);
	pdfChain = job.catch(() => {});
	return job;
};
const serialBatch = (fn) => {
	if (batchRunning) return Promise.reject(busy());
	batchRunning = true;
	return serialPdf(fn).finally(() => (batchRunning = false));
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

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const fail = (res, status, message) => res.status(status).json({ message });
const failText = (res, status, message) => res.status(status).type('text/plain; charset=utf-8').send(message);
const positiveInt = (s) => (/^[1-9]\d{0,9}$/.test(String(s)) ? Number(s) : null);
const fileName = (name) => String(name).replace(/[\\/:*?"<>|\p{Cc}\p{Cf}]/gu, '_').trim().slice(0, 150) || 'Отчет';

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', false);
// /API/login и /api/login/ не должны считаться входом: fail2ban ищет точный путь
app.set('case sensitive routing', true);
app.set('strict routing', true);

// ok, только если база читается и в папку можно писать — иначе сохранение сломано, хотя процесс жив
app.get('/healthz', (req, res) => {
	try {
		fs.accessSync(dataDir, fs.constants.R_OK | fs.constants.W_OK);
		if (!store.check()) throw new Error('SELECT 1 failed');
		res.type('text/plain').send('ok');
	} catch (e) {
		console.error('healthz', e.message);
		res.status(503).type('text/plain').send('data unavailable');
	}
});

// Морская вода живёт под /sea/, рядом будут другие анализы: её страницы, данные и оформление —
// в своём роутере с теми же строгими путями, на корне — стартовая страница и переадресации
const BASE = '/sea';
const sea = express.Router({ caseSensitive: true, strict: true });

// без долгого кэша: после выкладки браузер сразу берёт новые app.js/app.css (ETag даёт 304)
sea.use('/assets', express.static(path.join(__dirname, 'public'), { maxAge: 0 }));

// Страницы читаются один раз при старте: в них подставляется список анализов из lib/apps.js
const view = (name) => fs.readFileSync(path.join(__dirname, 'views', name), 'utf8');
const START_PAGE = view('start.html').replace('<!-- apps -->', startList());
const INDEX_PAGE = view('index.html').replace('<!-- apps -->', switcher('sea'));
const LOGIN_PAGE = view('login.html');
sea.get('/login', (req, res) => (sessions.fromRequest(req) ? res.redirect(BASE + '/') : res.type('html').send(LOGIN_PAGE)));
sea.get('/', (req, res) => (sessions.fromRequest(req) ? res.type('html').send(INDEX_PAGE) : res.redirect(BASE + '/login')));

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
sea.use('/api', (req, res, next) => {
	if (req.method === 'GET') return next();
	const origin = req.get('origin');
	if (origin && !sameOrigin(req, origin)) return fail(res, 403, 'Запрос с чужого сайта');
	next();
});

sea.post('/api/login', express.json({ limit: '10kb' }), async (req, res) => {
	const { user, password } = isObject(req.body) ? req.body : {};
	if (typeof user !== 'string' || typeof password !== 'string' || !sessions.checkCredentials(user, password)) {
		await new Promise((r) => setTimeout(r, 400));
		return fail(res, 401, 'Неверный логин или пароль');
	}
	sessions.setCookie(res);
	res.status(204).end();
});

// Выход только этого браузера; до проверки сессии, чтобы с истёкшей cookie тоже уйти без ошибки
sea.post('/api/logout', (req, res) => {
	sessions.revoke(req);
	sessions.clearCookie(res);
	res.status(204).end();
});

// PDF открывается в новом окне браузера: там нужна страница со ссылкой на вход, а не JSON
const PDF_PATH = /\/pdf$/;
const SESSION_PAGE = '<!doctype html><html lang="ru"><head><meta charset="utf-8"><title>Сессия закончилась</title>'
	+ '<meta name="viewport" content="width=device-width, initial-scale=1"></head>'
	+ '<body style="font-family: sans-serif; padding: 32px; line-height: 1.5"><h1 style="font-size: 20px">Сессия закончилась</h1>'
	+ '<p>Войдите снова и откройте PDF ещё раз: <a href="' + BASE + '/login">войти</a>.</p></body></html>';
sea.use('/api', (req, res, next) => {
	if (sessions.fromRequest(req)) return next();
	if (req.method === 'GET' && PDF_PATH.test(req.path)) return res.status(401).type('html').send(SESSION_PAGE);
	fail(res, 401, 'Сессия закончилась, войдите снова');
});

// headerDefaults — что печатается в шапке PDF, пока поля реквизитов пусты
const headerDefaults = { header: DEFAULT_HEADER.join('\n'), title: DEFAULT_TITLE };
sea.get('/api/settings', (req, res) => res.json({ ...store.getSettings(), headerDefaults }));

const CONFLICT_TEXT = {
	elements: 'Элементы изменили в другой вкладке. Обновите страницу, чтобы увидеть их',
	common: 'Общие поля изменили в другой вкладке. Обновите страницу, чтобы увидеть их',
	archiveCommon: 'Общие поля этой загрузки изменили в другой вкладке. Обновите страницу, чтобы увидеть их',
	current: 'Это текущая загрузка: её общие поля правятся над списком проб',
};
const validPart = (value, rev, check) => value === undefined || (check(value) && Number.isInteger(rev));
const MARK_FIELDS = ['markPage', 'markCol', 'markRow'];
sea.put('/api/settings', express.json({ limit: '1mb' }), async (req, res) => {
	const body = isObject(req.body) ? req.body : {};
	const { common, commonRev, elements, elementsRev } = body;
	const valid = validPart(common, commonRev, isObject)
		&& validPart(elements, elementsRev, (v) => Array.isArray(v) && v.length <= 500 && v.every(isObject));
	if (!valid) return fail(res, 400, 'Неверный формат настроек');
	const before = store.getSettings().common;
	let revs;
	try {
		revs = store.saveSettings({ common, commonRev, elements, elementsRev });
	} catch (e) {
		if (e instanceof ConflictError) return res.status(409).json({ message: CONFLICT_TEXT[e.part], conflict: e.part });
		throw e;
	}
	// поиск проб поменялся — у текущей загрузки другое число проб в истории
	const current = store.currentUploadId();
	if (common && current && MARK_FIELDS.some((f) => String(common[f] ?? '') !== before[f])) {
		// настройки уже записаны: ошибка подсчёта не должна выглядеть как несохранённые правки
		try {
			countSamples(current, await loadWorkbook(current));
		} catch (e) {
			console.error('sample count', e.message);
		}
	}
	res.json(revs);
});

// Следующий номер отчёта года из даты отчёта. Правится, если номера ушли на ошибочную загрузку
const counterOf = (year) => ({ year, next: store.getCounter()[year] ?? 1 });
sea.get('/api/counter', (req, res) => res.json(counterOf(reportYear(store.getSettings().common))));
const NUMBER_TEXT = 'Номер отчёта — целое число от 1 до 99999';
const validNumber = (n) => Number.isInteger(n) && n >= 1 && n <= 99999;
sea.put('/api/counter', express.json(), (req, res) => {
	const { year, next } = isObject(req.body) ? req.body : {};
	const valid = Number.isInteger(year) && year >= 2000 && year <= 2099 && validNumber(next);
	if (!valid) return fail(res, 400, NUMBER_TEXT);
	store.setCounter(year, next);
	res.json(counterOf(year));
});

sea.get('/api/uploads', (req, res) => res.json({ uploads: store.listUploads(), ...history }));

const XLSX_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
sea.post('/api/uploads', express.raw({ type: XLSX_TYPE, limit: MAX_XLSX_BYTES }), async (req, res) => {
	const body = req.body;
	if (!Buffer.isBuffer(body) || body.subarray(0, 2).toString() !== 'PK') return fail(res, 400, 'Нужен файл Excel в формате .xlsx');
	// «Первый № отчёта» со вкладки загрузки: новые пробы файла нумеруются с него
	const firstHeader = req.get('x-first-number');
	const first = firstHeader === undefined ? null : /^\d+$/.test(firstHeader) ? Number(firstHeader) : NaN;
	if (first !== null && !validNumber(first)) return fail(res, 400, NUMBER_TEXT);
	const workbook = new ExcelJS.Workbook();
	try {
		if (!(await checkZipSizes(body))) return fail(res, 400, 'Файл слишком большой после распаковки. Удалите из книги картинки и лишние листы');
		await workbook.xlsx.load(body);
	} catch (e) {
		return fail(res, 400, 'Не получилось прочитать файл. Сохраните его в Excel как .xlsx и загрузите снова');
	}
	let name = 'upload.xlsx';
	try {
		name = decodeURIComponent(req.get('x-file-name') || name);
	} catch (e) {}
	const { common, elements } = store.getSettings();
	const marks = findSamples(workbook, common).samples.map((s) => s.mark);
	// подписи столбцов сверяются с прошлой загрузкой до того, как новая станет текущей
	let changes = [];
	const previousId = store.currentUploadId();
	if (previousId) {
		try {
			changes = labelChanges(columnLabels(await loadWorkbook(previousId), elements), columnLabels(workbook, elements), elements);
		} catch (e) {
			console.error('labels', e.message);
		}
	}
	const upload = store.addUpload({ name, xlsx: body, marks, year: reportYear(common), first });
	// уже разобранная книга сразу идёт в кэш, второй раз файл не читаем
	cacheWorkbook(upload.id, Promise.resolve(workbook));
	const removed = store.prune(history);
	if (removed) forgetDeletedWorkbooks();
	res.status(201).json({ upload, removed, labelChanges: changes });
});

sea.delete('/api/uploads/:id', (req, res) => {
	const id = positiveInt(req.params.id);
	try {
		if (!id || !store.deleteUpload(id)) return fail(res, 404, 'Такой загрузки нет');
	} catch (e) {
		if (e instanceof ConflictError) return fail(res, 409, 'Последнюю загрузку удалить нельзя');
		throw e;
	}
	workbooks.delete(id);
	res.status(204).end();
});

const GONE = 'Загрузка удалена или не найдена. Откройте последнюю загрузку';
// Загрузка из адреса с книгой и настройками для неё: снимок архива или текущие (?settings=current)
const uploadContext = async (req) => {
	const id = positiveInt(req.params.id);
	const meta = id && store.getUploadMeta(id);
	if (!meta) return null;
	const settings = store.settingsFor(id, req.query.settings === 'current' ? 'current' : 'snapshot');
	return { meta, settings, workbook: await loadWorkbook(id) };
};
const DELETED = 'Проба удалена. Верните её в списке удалённых';
// Номера отчётов загрузки. Пробам текущей загрузки без номера (база из 2.1.0, сменилась
// строка-шаблон) номер выдаётся здесь; архивные номеров не тратят
const numbersOf = (ctx) => {
	if (ctx.meta.current) {
		const marks = findSamples(ctx.workbook, ctx.settings.common).samples.map((s) => s.mark);
		store.assignNumbers(ctx.meta.id, marks, reportYear(ctx.settings.common));
	}
	return store.getNumbers(ctx.meta.id);
};
const sampleOf = (ctx, rowParam) => {
	const row = positiveInt(rowParam);
	const sample = row && findSample(ctx.workbook, ctx.settings.common, row);
	return sample ? withEdits(sample, store.getEdits(ctx.meta.id), numbersOf(ctx), store.getDeleted(ctx.meta.id)) : null;
};
const includedSamples = (ctx) => {
	const edits = store.getEdits(ctx.meta.id), numbers = numbersOf(ctx), deleted = store.getDeleted(ctx.meta.id);
	return findSamples(ctx.workbook, ctx.settings.common).samples.map((s) => withEdits(s, edits, numbers, deleted)).filter((s) => s.include && !s.deleted);
};

sea.get('/api/uploads/:id/samples', async (req, res) => {
	const ctx = await uploadContext(req);
	if (!ctx) return fail(res, 404, GONE);
	const { samples, warning } = buildSamples(ctx.workbook, ctx.settings, store.getEdits(ctx.meta.id), numbersOf(ctx), store.getDeleted(ctx.meta.id));
	res.json({
		upload: { ...ctx.meta, sampleCount: countSamples(ctx.meta.id, ctx.workbook) },
		samples,
		warning,
		settingsMode: ctx.settings.mode,
		snapshotCommon: ctx.settings.mode === 'snapshot' ? ctx.settings.common : null,
		// для вкладки «Элементы и пороги»: она правит живые настройки
		labels: columnLabels(ctx.workbook, store.getSettings().elements),
		snapshotRev: ctx.settings.mode === 'snapshot' ? ctx.settings.commonRev : null,
	});
});

// Дата отчёта, дата анализа и прибор архива — в его снимке; текущие поля и другие загрузки не меняются
sea.put('/api/uploads/:id/common', express.json({ limit: '10kb' }), (req, res) => {
	const id = positiveInt(req.params.id);
	const { common, rev } = isObject(req.body) ? req.body : {};
	if (!isObject(common) || !Number.isInteger(rev) || rev < 0) return fail(res, 400, 'Неверный формат общих полей');
	let saved;
	try {
		saved = id && store.saveSnapshotCommon(id, common, rev);
	} catch (e) {
		if (e instanceof ConflictError) return res.status(409).json({ message: CONFLICT_TEXT[e.part], conflict: e.part });
		throw e;
	}
	if (!saved) return fail(res, 404, GONE);
	res.json({ rev: saved });
});

// Уже выданные номера диапазона — для предупреждения перед загрузкой и перенумерацией
sea.get('/api/numbers/taken', (req, res) => {
	const int = (v) => (/^\d{1,5}$/.test(String(v ?? '')) ? Number(v) : null);
	const year = int(req.query.year), from = int(req.query.from), to = int(req.query.to);
	const exclude = req.query.exclude === undefined ? null : positiveInt(req.query.exclude);
	const valid = year >= 2000 && year <= 2099 && validNumber(from) && validNumber(to) && from <= to && (req.query.exclude === undefined || exclude);
	if (!valid) return fail(res, 400, 'Неверный диапазон номеров');
	res.json(store.takenNumbers(year, from, to, exclude));
});

// Номера текущей загрузки заново: неудалённые пробы по порядку строк, с first
sea.post('/api/uploads/:id/renumber', express.json({ limit: '10kb' }), async (req, res) => {
	const first = isObject(req.body) ? req.body.first : undefined;
	if (!validNumber(first)) return fail(res, 400, NUMBER_TEXT);
	const id = positiveInt(req.params.id);
	const meta = id && store.getUploadMeta(id);
	if (!meta) return fail(res, 404, GONE);
	if (!meta.current) return fail(res, 409, 'Перенумеровать можно только текущую загрузку');
	const { common } = store.getSettings();
	const deleted = store.getDeleted(id);
	const marks = findSamples(await loadWorkbook(id), common).samples.filter((s) => deleted.get(s.row) !== s.mark).map((s) => s.mark);
	res.json(store.renumberUpload(id, marks, reportYear(common), first));
});

const validEdit = (e) => isObject(e) && typeof e.mark === 'string' && e.mark.trim() !== '' && e.mark.length <= 500;
sea.patch('/api/uploads/:id/samples', express.json({ limit: '1mb' }), (req, res) => {
	const id = positiveInt(req.params.id);
	if (!id || !store.getUploadMeta(id)) return fail(res, 404, GONE);
	const edits = isObject(req.body) ? req.body.edits : null;
	if (!Array.isArray(edits) || edits.length > 1000 || !edits.every(validEdit)) return fail(res, 400, 'Неверный формат правок');
	const numbers = store.getNumbers(id);
	store.saveEdits(id, edits.map((e) => toEdit(e, numbers)));
	res.status(204).end();
});

// Удаление скрывает пробу только в этой загрузке; маркировка — та, что видел специалист
for (const action of ['delete', 'restore']) {
	sea.post(`/api/uploads/:id/samples/:row/${action}`, express.json({ limit: '10kb' }), async (req, res) => {
		const id = positiveInt(req.params.id), row = positiveInt(req.params.row);
		const meta = id && row && store.getUploadMeta(id);
		if (!meta) return fail(res, 404, GONE);
		const mark = isObject(req.body) ? req.body.mark : null;
		if (typeof mark !== 'string' || mark.length > 500) return fail(res, 400, 'Неверный формат');
		if (action === 'delete') store.deleteSample(id, row, mark.trim());
		else {
			store.restoreSample(id, row);
			// архивные номеров не получают, у них номер не снимаем
			if (meta.current) store.releaseTakenNumber(id, mark.trim());
		}
		res.json({ sampleCount: countSamples(id, await loadWorkbook(id)) });
	});
}

// Прошлый анализ, выбранный специалистом для сравнения: значения той пробы по снимку настроек её загрузки.
// Загрузку удалили или пробы в ней больше нет — null, отчёт печатается без сравнения
const previousOf = async (ctx, sample) => {
	const id = positiveInt(sample.compareUpload);
	if (!id || !sample.compareMark || !store.getUploadMeta(id)) return null;
	if (id === ctx.meta.id && sample.compareMark === sample.mark) return null;
	const settings = store.settingsFor(id, 'snapshot');
	const workbook = await loadWorkbook(id);
	const found = findSamples(workbook, settings.common).samples.find((s) => s.mark === sample.compareMark);
	if (!found) return null;
	const prev = withEdits(found, store.getEdits(id), store.getNumbers(id));
	return { uploadId: id, mark: prev.mark, number: prev.number, dateOtb: prev.dateOtb, values: sampleValues(workbook, settings, prev.row) };
};

sea.get('/api/uploads/:id/samples/:row/values', async (req, res) => {
	const ctx = await uploadContext(req);
	if (!ctx) return fail(res, 404, GONE);
	const sample = sampleOf(ctx, req.params.row);
	if (!sample) return fail(res, 404, 'Такой пробы нет');
	if (sample.deleted) return fail(res, 404, DELETED);
	const values = sampleValues(ctx.workbook, ctx.settings, sample.row);
	const previous = await previousOf(ctx, sample);
	const pairs = previous ? pairPrevious(values, previous.values) : [];
	res.json({
		row: sample.row,
		mark: sample.mark,
		values: values.map((v, i) => ({ ...v, previous: pairs[i] ? { display: pairs[i].display, status: pairs[i].status } : null })),
		previous: previous && { uploadId: previous.uploadId, mark: previous.mark, number: previous.number, dateOtb: previous.dateOtb },
		compareMissing: !!sample.compareMark && !previous,
	});
});

const sendFile = (res, buffer, { type, disposition, name, fallback }) => res.type(type)
	.set('Cache-Control', 'no-store')
	.set('Content-Disposition', `${disposition}; filename="${fallback}"; filename*=UTF-8''${encodeURIComponent(name)}`)
	.send(buffer);
const BUSY_TEXT = 'Сейчас собираются другие отчёты. Попробуйте через минуту.';
const NOTHING_TEXT = 'Ни одна проба не отмечена для общего PDF и ZIP.';
const baseName = (meta) => meta.name.replace(/\.xlsx$/i, '');
// «2026_11_28_ДЗ_1М18.11.2026 Точаев»: дата выгрузки по Москве, контейнер живёт в UTC
const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Europe/Moscow' }).replaceAll('-', '_');
const reportName = (name, day = today()) => `${day}_ДЗ_${name}`;

sea.get('/api/uploads/:id/samples/:row/pdf', async (req, res) => {
	const ctx = await uploadContext(req);
	if (!ctx) return failText(res, 404, GONE);
	const sample = sampleOf(ctx, req.params.row);
	if (!sample) return failText(res, 404, 'Такой пробы нет.');
	if (sample.deleted) return failText(res, 404, DELETED);
	try {
		const pdf = await serialPdf(async () => renderReport({
			arrDia: ctx.settings.elements, ...sampleReport(ctx.workbook, ctx.settings, sample), previous: await previousOf(ctx, sample),
		}));
		sendFile(res, pdf, { type: 'application/pdf', disposition: 'inline', name: fileName(reportName(sample.mark)) + '.pdf', fallback: 'report.pdf' });
	} catch (e) {
		if (e.busy) return failText(res, 503, BUSY_TEXT);
		throw e;
	}
});

sea.get('/api/uploads/:id/pdf', async (req, res) => {
	const ctx = await uploadContext(req);
	if (!ctx) return failText(res, 404, GONE);
	const samples = includedSamples(ctx);
	if (!samples.length) return failText(res, 409, NOTHING_TEXT);
	try {
		const title = `Отчеты ${baseName(ctx.meta)}`;
		// прошлые анализы читаются внутри очереди: каждая книга — это память
		const pdf = await serialBatch(async () => {
			const reports = [];
			for (const s of samples) reports.push({ ...sampleReport(ctx.workbook, ctx.settings, s), previous: await previousOf(ctx, s) });
			return renderReports({ arrDia: ctx.settings.elements, reports, title });
		});
		sendFile(res, pdf, { type: 'application/pdf', disposition: 'inline', name: fileName(reportName(baseName(ctx.meta))) + '.pdf', fallback: 'reports.pdf' });
	} catch (e) {
		if (e.busy) return failText(res, 503, BUSY_TEXT);
		throw e;
	}
});

// В архиве файл на пробу; совпавшие имена получают « (2)», « (3)»
const uniqueNames = () => {
	const used = new Set();
	return (name) => {
		let candidate = name;
		for (let n = 2; used.has(candidate.toLowerCase()); n++) candidate = `${name} (${n})`;
		used.add(candidate.toLowerCase());
		return candidate;
	};
};

sea.get('/api/uploads/:id/zip', async (req, res) => {
	const ctx = await uploadContext(req);
	if (!ctx) return failText(res, 404, GONE);
	const samples = includedSamples(ctx);
	if (!samples.length) return failText(res, 409, NOTHING_TEXT);
	try {
		// одна дата на архив, даже если сборка перешла через полночь
		const day = today();
		const zip = await serialBatch(async () => {
			const archive = new JSZip();
			const unique = uniqueNames();
			for (const sample of samples) {
				const pdf = await renderReport({ arrDia: ctx.settings.elements, ...sampleReport(ctx.workbook, ctx.settings, sample), previous: await previousOf(ctx, sample) });
				archive.file(unique(fileName(reportName(sample.mark, day))) + '.pdf', pdf);
			}
			return archive.generateAsync({ type: 'nodebuffer', compression: 'STORE' });
		});
		sendFile(res, zip, { type: 'application/zip', disposition: 'attachment', name: fileName(reportName(baseName(ctx.meta), day)) + '.zip', fallback: 'reports.zip' });
	} catch (e) {
		if (e.busy) return failText(res, 503, BUSY_TEXT);
		throw e;
	}
});

sea.use('/api', (req, res) => fail(res, 404, 'Нет такого адреса'));

sea.use((err, req, res, next) => {
	if (err.type === 'entity.too.large') return fail(res, 413, req.path === '/api/uploads' ? 'Файл больше 5 МБ' : 'Слишком большой запрос');
	if (err.type === 'entity.parse.failed') return fail(res, 400, 'Неверный JSON');
	console.error(err);
	if (PDF_PATH.test(req.path)) return failText(res, 500, 'Ошибка на сервере, PDF не собран. Закройте окно и попробуйте ещё раз');
	fail(res, 500, 'Ошибка на сервере, попробуйте ещё раз');
});

app.get('/', (req, res) => res.type('html').send(START_PAGE));
// старые закладки и /sea без слеша: относительные адреса страницы считаются от /sea/
app.get('/login', (req, res) => res.redirect(BASE + '/login'));
app.get(BASE, (req, res) => res.redirect(BASE + '/'));
app.use(BASE, sea);
// вкладка, открытая до переезда, шлёт запросы по старым адресам
app.use('/api', (req, res) => fail(res, 410, 'Приложение переехало. Обновите страницу'));

app.listen(port, () => console.log('Working on', port));
