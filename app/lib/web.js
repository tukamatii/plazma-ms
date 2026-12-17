// Общее для всех анализов сайта: роутер с входом и защитой /api, приём xlsx, очередь сборки PDF,
// отдача файлов. Каждый анализ — свой роутер под своим путём (/sea, /kha) поверх этого каркаса.

const express = require('express');
const ExcelJS = require('exceljs');
const JSZip = require('jszip');
const path = require('path');
const { compilePage } = require('./template');

const PUBLIC_DIR = path.join(__dirname, '..', 'public');
const XLSX_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const fail = (res, status, message) => res.status(status).json({ message });
const failText = (res, status, message) => res.status(status).type('text/plain; charset=utf-8').send(message);
const positiveInt = (s) => (/^[1-9]\d{0,9}$/.test(String(s)) ? Number(s) : null);
const fileName = (name) => String(name).replace(/[\\/:*?"<>|\p{Cc}\p{Cf}]/gu, '_').trim().slice(0, 150) || 'Отчет';
// «2026_11_28»: дата по Москве, контейнер живёт в UTC
const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Europe/Moscow' }).replaceAll('-', '_');

const sendFile = (res, buffer, { type, disposition, name, fallback }) => res.type(type)
	.set('Cache-Control', 'no-store')
	.set('Content-Disposition', `${disposition}; filename="${fallback}"; filename*=UTF-8''${encodeURIComponent(name)}`)
	.send(buffer);

// PDF и чтение Excel идут по одному на весь сайт: два анализа вместе тоже не должны превысить лимит памяти.
// Больше трёх в очереди — «занято»; выгрузка всех проб — одна задача, и одновременно идёт только одна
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

// xlsx — это zip. Размеры из оглавления архива проверяются сразу, но им нельзя верить: их можно подделать.
// Поэтому каждая запись ещё и распаковывается потоком со счётчиком, до ExcelJS, который распаковал бы её целиком.
// Файл лаборатории после распаковки — около 1 МБ, лист — 0,8 МБ, это ~14 МБ кучи в ExcelJS. Лист в 2 МБ
// займёт ~40 МБ: две книги в кэше моря и третья в разборе ещё помещаются в кучу 192 МБ
const MAX_XLSX_BYTES = 5 * 1024 * 1024;
const MAX_UNZIPPED_BYTES = 4 * 1024 * 1024;
const MAX_ENTRY_BYTES = 2 * 1024 * 1024;
const inflatedSize = (entry, limit) => new Promise((resolve, reject) => {
	let size = 0;
	const stream = entry.nodeStream('nodebuffer');
	stream.on('data', (chunk) => {
		size += chunk.length;
		if (size > limit) {
			stream.pause();
			stream.removeAllListeners('data');
			resolve(size);
		}
	});
	stream.on('end', () => resolve(size));
	stream.on('error', reject);
});
const checkZipSizes = async (buffer) => {
	const zip = await JSZip.loadAsync(buffer);
	const entries = Object.values(zip.files).filter((e) => !e.dir);
	let declared = 0;
	for (const entry of entries) {
		const size = (entry._data && entry._data.uncompressedSize) || 0;
		if (size > MAX_ENTRY_BYTES) return false;
		declared += size;
	}
	if (declared > MAX_UNZIPPED_BYTES) return false;
	let total = 0;
	for (const entry of entries) {
		const size = await inflatedSize(entry, Math.min(MAX_ENTRY_BYTES, MAX_UNZIPPED_BYTES - total));
		if (size > MAX_ENTRY_BYTES) return false;
		total += size;
		if (total > MAX_UNZIPPED_BYTES) return false;
	}
	return true;
};

class UploadError extends Error {
	constructor(message, status = 400) {
		super(message);
		this.status = status;
	}
}
// Тело запроса → use(книга Excel) в общей очереди: так разбор не идёт параллельно с PDF и другими файлами, а книга
// не живёт дольше разбора. Неподходящий файл — UploadError с текстом для специалиста
const readXlsx = (body, use = (workbook) => workbook) => {
	if (!Buffer.isBuffer(body) || body.subarray(0, 2).toString() !== 'PK') return Promise.reject(new UploadError('Нужен файл Excel в формате .xlsx'));
	return serialPdf(async () => {
		const workbook = new ExcelJS.Workbook();
		let fits;
		try {
			fits = await checkZipSizes(body);
			if (fits) await workbook.xlsx.load(body);
		} catch (e) {
			throw new UploadError('Не получилось прочитать файл. Сохраните его в Excel как .xlsx и загрузите снова');
		}
		if (!fits) throw new UploadError('Файл слишком большой после распаковки. Удалите из книги картинки и лишние листы');
		return use(workbook);
	}).catch((e) => {
		throw e.busy ? new UploadError('Сейчас сервер читает другие файлы. Попробуйте через минуту', 503) : e;
	});
};
const xlsxBody = () => express.raw({ type: XLSX_TYPE, limit: MAX_XLSX_BYTES });
const uploadName = (req) => {
	try {
		return decodeURIComponent(req.get('x-file-name') || 'upload.xlsx');
	} catch (e) {
		return 'upload.xlsx';
	}
};

// Изменяющие запросы — только со своей страницы: cookie SameSite=Strict, JSON/xlsx вместо форм
// (браузер не пошлёт их с чужого сайта без preflight) и точная проверка Origin
const sameOrigin = (req, origin, publicOrigin) => {
	if (publicOrigin) return origin === publicOrigin;
	try {
		return new URL(origin).host === req.get('host');
	} catch (e) {
		return false;
	}
};

// PDF открывается в новом окне браузера: там нужна страница со ссылкой на вход, а не JSON
const PDF_PATH = /\/pdf$/;
const sessionPage = (base) => '<!doctype html><html lang="ru"><head><meta charset="utf-8"><title>Сессия закончилась</title>'
	+ '<meta name="viewport" content="width=device-width, initial-scale=1"></head>'
	+ '<body style="font-family: sans-serif; padding: 32px; line-height: 1.5"><h1 style="font-size: 20px">Сессия закончилась</h1>'
	+ '<p>Войдите снова и откройте PDF ещё раз: <a href="' + base + '/login">войти</a>.</p></body></html>';

// Каркас анализа под base: оформление, вход и выход, страница, проверка Origin и сессии для /api.
// Маршруты анализа добавляются в возвращённый роутер, в конце — finish(router)
const appRouter = ({ base, sessions, publicOrigin, page, loginPage }) => {
	const router = express.Router({ caseSensitive: true, strict: true });
	// шаблон #app компилируется здесь, при старте: в браузер уходит готовая функция render
	const compiled = compilePage(page);
	router.get('/assets/render.js', (req, res) => res.type('js').set('Cache-Control', 'no-cache').send(compiled.render));
	// без долгого кэша: после выкладки браузер сразу берёт новые app.js/app.css (ETag даёт 304)
	router.use('/assets', express.static(PUBLIC_DIR, { maxAge: 0 }));
	router.get('/login', (req, res) => (sessions.fromRequest(req) ? res.redirect(base + '/') : res.type('html').send(loginPage)));
	router.get('/', (req, res) => (sessions.fromRequest(req) ? res.type('html').send(compiled.page) : res.redirect(base + '/login')));

	router.use('/api', (req, res, next) => {
		if (req.method === 'GET') return next();
		const origin = req.get('origin');
		if (origin && !sameOrigin(req, origin, publicOrigin)) return fail(res, 403, 'Запрос с чужого сайта');
		next();
	});

	router.post('/api/login', express.json({ limit: '10kb' }), async (req, res) => {
		const { user, password } = isObject(req.body) ? req.body : {};
		if (typeof user !== 'string' || typeof password !== 'string' || !sessions.checkCredentials(user, password)) {
			await new Promise((r) => setTimeout(r, 400));
			return fail(res, 401, 'Неверный логин или пароль');
		}
		sessions.setCookie(res);
		res.status(204).end();
	});

	// Выход только этого браузера; до проверки сессии, чтобы с истёкшей cookie тоже уйти без ошибки
	router.post('/api/logout', (req, res) => {
		sessions.revoke(req);
		sessions.clearCookie(res);
		res.status(204).end();
	});

	const expired = sessionPage(base);
	router.use('/api', (req, res, next) => {
		if (sessions.fromRequest(req)) return next();
		if (req.method === 'GET' && PDF_PATH.test(req.path)) return res.status(401).type('html').send(expired);
		fail(res, 401, 'Сессия закончилась, войдите снова');
	});
	return router;
};

const finish = (router) => {
	router.use('/api', (req, res) => fail(res, 404, 'Нет такого адреса'));
	router.use((err, req, res, next) => {
		if (err.type === 'entity.too.large') return fail(res, 413, req.path === '/api/uploads' ? 'Файл больше 5 МБ' : 'Слишком большой запрос');
		if (err.type === 'entity.parse.failed') return fail(res, 400, 'Неверный JSON');
		// битый %-код в адресе, неизвестная кодировка тела — ошибка запроса, а не сервера
		if (err.status >= 400 && err.status < 500) return fail(res, err.status, 'Неверный запрос');
		console.error(err);

		if (PDF_PATH.test(req.path)) return failText(res, 500, 'Ошибка на сервере, PDF не собран. Закройте окно и попробуйте ещё раз');
		fail(res, 500, 'Ошибка на сервере, попробуйте ещё раз');
	});
	return router;
};

const BUSY_TEXT = 'Сейчас собираются другие отчёты. Попробуйте через минуту.';

module.exports = {
	XLSX_TYPE, BUSY_TEXT, UploadError, isObject, fail, failText, positiveInt, fileName, today, sendFile, serialPdf, serialBatch,
	readXlsx, xlsxBody, uploadName, appRouter, finish,
};
