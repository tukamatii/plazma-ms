// Логика страницы без браузера: app.js в vm, fetch и окно подтверждения подменены, computed — геттеры,
// методы привязаны к объекту. Шаблон и Vue не участвуют — проверяется поведение методов.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const src = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');

// routes(method, url, body) → { status, json }; calls — что страница отправила
const page = (routes) => {
	const calls = [];
	let options;
	const Vue = { createApp: (o) => ((options = o), { mount() {} }), nextTick: (fn) => Promise.resolve().then(fn) };
	const fetch = async (url, init = {}) => {
		const body = typeof init.body === 'string' ? JSON.parse(init.body) : init.body;
		calls.push({ method: init.method, url, body });
		const r = routes(init.method, url, body) || {};
		const status = r.status ?? 200;
		return { status, ok: status < 400, json: async () => r.json ?? null, headers: { get: () => '' } };
	};
	vm.runInNewContext(src, {
		Vue, console, URLSearchParams, Blob: class {}, setTimeout, clearTimeout, fetch, AbortController, Intl,
		location: { hash: '', search: '', pathname: '/' }, history: { replaceState() {} },
		document: { getElementById: () => null }, window: {}, matchMedia: () => ({ matches: false }),
	});
	const app = Object.assign({}, options.data());
	for (const [k, f] of Object.entries(options.computed)) Object.defineProperty(app, k, { get: f.bind(app) });
	for (const [k, f] of Object.entries(options.methods)) app[k] = f.bind(app);
	// окно подтверждения сразу отвечает «да», как раньше confirm
	app.$refs = { dialog: { open: false, showModal() { app.answerDialog(true); }, close() {} } };
	app.$watch = () => {};
	return { app, calls };
};
const settled = () => new Promise((r) => setTimeout(r, 20));
// объекты из vm — из другого realm: deepStrictEqual сравнивает и прототипы, поэтому через JSON
const plain = (v) => JSON.parse(JSON.stringify(v));

test('сохранение: упавшее перечитывание после сохранения не оставляет «Не сохранено»', async () => {
	let uploadsFail = 1;
	const { app } = page((m, url) => {
		if (m === 'PUT' && url === 'api/settings') return { json: { commonRev: 2, elementsRev: 1 } };
		if (m === 'GET' && url === 'api/uploads') return uploadsFail-- > 0 ? { status: 502 } : { json: { uploads: [{ id: 1, current: true }], keepDays: 1, keepMb: 1 } };
		if (url.startsWith('api/uploads/1/samples')) return { json: { upload: { sampleCount: 0 }, samples: [] } };
		if (url === 'api/counter') return { json: { year: 2026, next: 1 } };
		return { json: {} };
	});
	Object.assign(app, { uploads: [{ id: 1, current: true }], uploadId: 1, sampleData: { samples: [] }, common: { markCol: 'B' }, saved: { common: '{"markCol":"A"}', elements: '[]' } });
	await app.flushSave();
	assert.deepEqual([app.save.state, app.dirtySettings], ['saved', false]);
	assert.equal(await app.saveNow(), true);
});

test('сохранение: «Отметить все» не отправляет пробу без маркировки, остальные правки уходят', async () => {
	const { app, calls } = page((m, url, body) => {
		if (m === 'PATCH') return body.edits.some((e) => !e.mark.trim()) ? { status: 400, json: { message: 'Неверный формат правок' } } : { status: 204 };
		return { json: {} };
	});
	Object.assign(app, { uploadId: 1, uploads: [{ id: 1, current: true }], saved: { common: JSON.stringify(app.common), elements: '[]' } });
	app.sampleData = { samples: [{ row: 4, mark: '', counts: {}, outside: [] }, { row: 5, mark: 'A', counts: {}, outside: [] }] };
	app.sampleFields = { '': { include: false, obem: '' }, A: { include: false, obem: '' } };
	app.toggleAll();
	await app.flushSave();
	assert.deepEqual([app.save.state, [...app.dirtyMarks]], ['saved', []]);
	const patch = calls.find((c) => c.method === 'PATCH');
	assert.deepEqual(patch.body.edits.map((e) => [e.mark, e.include]), [['A', true]]);
});

test('сохранение: конфликт общих полей не задерживает правки проб, повтора нет', async () => {
	const { app, calls } = page((m, url) => {
		if (m === 'PUT' && url === 'api/settings') return { status: 409, json: { message: 'Общие поля изменили', conflict: 'common' } };
		if (m === 'PATCH') return { status: 204 };
		return { json: {} };
	});
	Object.assign(app, { uploads: [{ id: 1, current: true }], uploadId: 1, sampleData: { samples: [{ row: 5, mark: 'A' }] }, common: { date: '01.11.2026' } });
	app.saved = { common: '{}', elements: '[]' };
	app.sampleFields = { A: { include: true, obem: '50' } };
	app.dirtyMarks.add('A');
	await app.flushSave();
	await settled();
	assert.deepEqual([app.save.state, app.save.conflict, !!app.save.timer, [...app.dirtyMarks]], ['error', 'common', false, []]);
	assert.ok(calls.some((c) => c.method === 'PATCH'));
	// разошедшаяся часть ждёт «Обновить данные», остальное сохранено — PDF и переходы не блокируются
	assert.equal(await app.saveNow(), true);
});

test('сохранение: конфликт полей прошлой загрузки не переходит на другую загрузку', async () => {
	const { app, calls } = page((m, url) => {
		if (m === 'PUT' && url === 'api/uploads/2/common') return { status: 409, json: { message: 'изменили', conflict: 'archiveCommon' } };
		if (m === 'PUT' && url === 'api/uploads/3/common') return { json: { rev: 8 } };
		if (url.startsWith('api/uploads/3/samples')) return { json: { upload: { sampleCount: 0 }, samples: [], snapshotCommon: { date: '01.10.2026' }, snapshotRev: 7 } };
		if (url === 'api/counter') return { json: { year: 2026, next: 10 } };
		return { json: {} };
	});
	Object.assign(app, { uploads: [{ id: 1, current: true }, { id: 2 }, { id: 3 }], uploadId: 2, sampleData: { samples: [] } });
	app.saved = { common: JSON.stringify(app.common), elements: '[]' };
	app.archive = { id: 2, common: { date: '01.09.2026', dataAnalize: '', pribor: '' }, rev: 3, saved: '{}' };
	await app.flushSave();
	assert.equal(app.save.conflict, 'archiveCommon');
	await app.selectUpload(3);
	assert.equal(app.save.conflict, '');
	app.archive.common.date = '02.10.2026';
	assert.equal(await app.saveNow(), true);
	assert.ok(calls.some((c) => c.url === 'api/uploads/3/common'));
});

test('ответ 400 не повторяется, 502 — повторяется', async () => {
	for (const [status, retries] of [[400, false], [502, true]]) {
		const { app } = page((m) => (m === 'PATCH' ? { status, json: { message: 'ошибка ' + status } } : { json: {} }));
		Object.assign(app, { uploadId: 1, uploads: [{ id: 1, current: true }], sampleData: { samples: [{ row: 5, mark: 'A' }] } });
		app.saved = { common: JSON.stringify(app.common), elements: '[]' };
		app.sampleFields = { A: { include: true } };
		app.dirtyMarks.add('A');
		await app.flushSave();
		assert.equal(!!app.save.timer, retries, String(status));
		assert.equal(app.save.error.includes('повторю'), retries, String(status));
		clearTimeout(app.save.timer);
	}
});

test('номер пробы: вид 240-26, повтор у другой маркировки, пустой — без подсветки', () => {
	const { app } = page(() => ({ json: {} }));
	app.sampleData = { samples: ['A', 'B', 'B', 'C', 'D', 'E'].map((mark, i) => ({ row: i + 7, mark })) };
	app.sampleFields = { A: { number: '250' }, B: { number: '240-26' }, C: { number: '240-26' }, D: { number: '' }, E: { number: '250/26' } };
	assert.deepEqual(plain(app.numberProblems), { A: 'Нужен номер вида 240-26', C: 'Такой номер у пробы B', E: 'Нужен номер вида 240-26' });
});

test('пороги: ошибки строки и правила «ошибки в настройках»', () => {
	const { app } = page(() => ({ json: {} }));
	const problems = (item) => plain(app.rowProblems({ col: 'E', max: '10', min: '1', factor: '1', digits: '', ...item }).map((p) => p.text));
	assert.deepEqual(problems({}), []);
	assert.deepEqual(problems({ col: '', max: '' }), ['нужен столбец', 'нужен максимум']);
	assert.deepEqual(problems({ min: '12' }), ['минимум больше максимума']);
	assert.deepEqual(problems({ min: '' }), []);
	// отступа больше нет: старое значение в порогах ни на что не влияет
	assert.deepEqual(problems({ margin: '500' }), []);
	assert.deepEqual(problems({ factor: 'abc', digits: '16' }), ['множитель — не число', 'знач. цифр — целое от 1 до 15 или пусто']);
});

test('даты: календарь гггг-мм-дд ⇄ дд.мм.гггг, чужой вид — пусто', () => {
	const { app } = page(() => ({ json: {} }));
	assert.equal(app.toIsoDate('05.12.2026'), '2026-12-05');
	assert.equal(app.fromIsoDate('2026-12-05'), '05.12.2026');
	for (const bad of ['', '5.12.2026', '2026-12-05', null]) assert.equal(app.toIsoDate(bad), '', String(bad));
	assert.equal(app.fromIsoDate(''), '');
});

test('подтверждение окном страницы: «Отмена» не удаляет загрузку, «Удалить» удаляет', async () => {
	const { app, calls } = page((m, url) => {
		if (m === 'GET' && url === 'api/uploads') return { json: { uploads: [{ id: 2, current: true }], keepDays: 1, keepMb: 1 } };
		if (url.startsWith('api/uploads/2/samples')) return { json: { upload: { sampleCount: 0 }, samples: [] } };
		if (url === 'api/counter') return { json: { year: 2026, next: 1 } };
		return { json: {} };
	});
	Object.assign(app, { uploads: [{ id: 1, name: 'old.xlsx', current: false }, { id: 2, current: true }], uploadId: 1 });
	let answer = false, title = '';
	app.$refs.dialog.showModal = () => {
		title = app.dialog.title;
		app.answerDialog(answer);
	};
	await app.deleteUpload();
	assert.deepEqual([title, calls.some((c) => c.method === 'DELETE')], ['Удалить загрузку «old.xlsx»?', false]);
	answer = true;
	await app.deleteUpload();
	assert.deepEqual(plain(calls.filter((c) => c.method === 'DELETE').map((c) => c.url)), ['api/uploads/1']);
});
