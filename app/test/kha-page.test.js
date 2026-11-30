// Страница протокола КХА без браузера: шаблон компилируется тем же Vue, имена шаблона есть в kha.js,
// методы правки ячеек и проверок работают на настоящем kha-shared.js.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const khaShared = require('../public/kha-shared');

const root = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'views', 'kha.html'), 'utf8');
const src = fs.readFileSync(path.join(root, 'public', 'kha.js'), 'utf8');
const template = html.slice(html.indexOf('>', html.indexOf('<div id="app"')) + 1, html.lastIndexOf('</div>'));

// Минимальный document: компилятор браузерной сборки декодирует сущности через innerHTML
const fakeDocument = {
	createElement: () => ({
		textContent: '',
		children: [],
		set innerHTML(v) {
			const attr = /^<div foo="([\s\S]*)">$/.exec(v);
			if (attr) this.children = [{ getAttribute: () => attr[1].replace(/&quot;/g, '"').replace(/&amp;/g, '&') }];
			else this.textContent = v;
		},
	}),
};
const loadVue = () => {
	const ctx = { console, document: fakeDocument, window: {} };
	vm.createContext(ctx);
	vm.runInContext(fs.readFileSync(path.join(root, 'public', 'vue-3.5.13.global.prod.js'), 'utf8'), ctx);
	return ctx.Vue;
};
// fetch — подмена: (method, url, body) → { status, json }
const componentOptions = (fetch = async () => ({ status: 200, ok: true, json: async () => ({}) })) => {
	let options;
	const Vue = { createApp: (o) => ((options = o), { mount() {} }), nextTick: (fn) => Promise.resolve().then(fn) };
	vm.runInNewContext(src, {
		Vue, khaShared, console, location: { hash: '', search: '', pathname: '/kha/' }, URLSearchParams, Blob: class {}, setTimeout, clearTimeout, Intl,
		AbortController, fetch, history: { replaceState() {} }, document: { getElementById: () => null },
	});
	return options;
};
// Компонент без Vue: computed — геттеры, методы привязаны
const page = (routes) => {
	const calls = [];
	const fetch = routes && (async (url, init = {}) => {
		const body = typeof init.body === 'string' ? JSON.parse(init.body) : init.body;
		calls.push({ method: init.method, url, body });
		const r = routes(init.method, url, body) || {};
		const status = r.status ?? 200;
		return { status, ok: status < 400, json: async () => r.json ?? null };
	});
	const options = componentOptions(fetch || undefined);
	const app = Object.assign({}, options.data());
	for (const [k, f] of Object.entries(options.computed)) Object.defineProperty(app, k, { get: f.bind(app) });
	for (const [k, f] of Object.entries(options.methods)) app[k] = f.bind(app);
	app.calls = calls;
	return app;
};
const plain = (v) => JSON.parse(JSON.stringify(v));

test('шаблон КХА компилируется без ошибок и предупреждений', () => {
	const problems = [];
	loadVue().compile(template, { onError: (e) => problems.push(e.message), onWarn: (e) => problems.push(e.message) });
	assert.deepEqual(problems, []);
});

const JS_WORDS = new Set(['true', 'false', 'null', 'undefined', 'typeof', 'in', 'of', 'new', 'Number', 'String', 'JSON', 'Math', 'Date', '$event', '$refs', '$el']);
const expressions = () => {
	const list = [];
	for (const m of template.matchAll(/\s(?::|@|v-)[\w.:-]+="([^"]*)"/g)) list.push(m[1]);
	for (const m of template.matchAll(/\{\{([\s\S]*?)\}\}/g)) list.push(m[1]);
	return list;
};
const aliases = () => {
	const names = new Set();
	for (const m of template.matchAll(/v-for="\(?([\w\s,]+?)\)?\s+in\s/g)) m[1].split(',').forEach((n) => names.add(n.trim()));
	return names;
};
const rootNames = (expr) => expr
	.replace(/'(?:[^'\\]|\\.)*'|`(?:[^`\\]|\\.)*`/g, "''")
	.replace(/\(?[\w\s,]+?\)?\s+in\s/, '')
	.match(/(?<![.\w$'])[A-Za-z_$][\w$]*(?!\s*:(?!:))/g) || [];

test('все имена из шаблона КХА есть в компоненте', () => {
	const options = componentOptions();
	const known = new Set([...Object.keys(options.data()), ...Object.keys(options.computed), ...Object.keys(options.methods), ...aliases(), ...JS_WORDS]);
	const unknown = new Set();
	for (const expr of expressions()) for (const name of rootNames(expr)) if (!known.has(name)) unknown.add(name);
	assert.deepEqual([...unknown], []);
});

test('id, на которые ссылается kha.js, есть в шаблоне', () => {
	for (const ref of ['newName', 'dialog', 'tab-protocols', 'tab-uploads', 'tab-elements']) assert.match(template, new RegExp(`ref="${ref}"`), ref);
	for (const id of ['protocol-title', 'upload-title', 'add-samples', 'adding-upload', 'first-number', 'elements-all', 'f-number', 'f-date', 'f-customer', 'f-count', 'f-received', 'f-analysed']) {
		assert.match(template, new RegExp(`id="${id}"`), id);
	}
	for (const prefix of ['move-up-', 'move-down-']) assert.ok(template.includes(`'${prefix}' + s.id`), prefix);
	for (const prefix of ['el-up-', 'el-down-', 'name-', 'symbol-']) assert.ok(template.includes(`'${prefix}' + e._id`), prefix);
});

test('ячейка: значение как в файле или пустое — правки нет, другое — ручная правка', () => {
	const app = page();
	const s = { values: { Na: 0.25600000000000001, Fe: null }, manual: {} };
	const na = { symbol: 'Na', header: '', pdk: '200' }, fe = { symbol: 'Fe', header: '', pdk: '100' };
	assert.equal(app.cellValue(s, na), '0.256');
	app.setManual(s, na, ' 0.256 ');
	assert.deepEqual({ ...s.manual }, {});
	app.setManual(s, na, '0.26');
	assert.deepEqual({ ...s.manual }, { Na: '0.26' });
	assert.match(app.cellTitle(s, na), /Изменено вручную, в файле: 0\.256/);
	app.setManual(s, na, '');
	assert.deepEqual({ ...s.manual }, {});
	assert.deepEqual({ ...app.cellClass(s, fe) }, { 'is-manual': false, 'is-empty': true, 'is-over': false, 'is-long': false });
	app.setManual(s, fe, '620');
	assert.deepEqual({ ...app.cellClass(s, fe) }, { 'is-manual': true, 'is-empty': false, 'is-over': true, 'is-long': false });
	// в таблице на 8 проб длинное число в PDF целиком не влезет — ячейка подсвечена
	app.protocol = { samples: Array.from({ length: 8 }, (_, id) => ({ id, values: {}, manual: {} })), elements: [] };
	app.setManual(s, fe, '-0.00000012345678912345');
	assert.equal(app.cellClass(s, fe, 0)['is-long'], true);
	app.protocol = null;
	// очищенная ячейка без правки снова показывает значение файла, а не пустоту
	const target = { value: '' };
	app.onCell(s, na, { target });
	assert.deepEqual([target.value, s.manual.Na], ['0.256', undefined]);
	app.fromFile(s, fe);
	assert.equal(app.isManual(s, fe), false);
	// символ «toString» не достаёт функцию из прототипа
	assert.equal(app.cellValue(s, { symbol: 'toString', header: '' }), '');
});

test('«Вернуть» из уведомления не трогает другой протокол: при открытии другого уведомление уходит', async () => {
	const app = page();
	const p31 = { id: 31, samples: [{ id: 1, label: 'A1', values: {}, manual: {} }], elements: [] };
	app.protocol = p31;
	app.protocolId = 31;
	app.removeSample(0);
	assert.equal(app.toast.protocolId, 31);
	const undo = app.toast.undo;
	app.protocol = { id: 32, samples: [{ id: 1, label: 'B1', values: {}, manual: {} }], elements: [] };
	undo();
	assert.deepEqual([p31.samples.map((x) => x.label), app.protocol.samples.map((x) => x.label)], [['A1'], ['B1']]);
});

test('проверки перед PDF: повтор номера в году и несовпадение числа проб', () => {
	const app = page();
	app.protocols = [{ id: 1, number: 31, year: 2026, date: '28.11.2026' }, { id: 2, number: 32, year: 2026 }];
	app.protocol = {
		id: 2, number: 32, year: 2026, date: '29.11.2026', datesToCheck: false,
		fields: { customer: 'Иванов', count: 'Один образец', received: '25.11.2026', analysed: '26.11.2026' },
		samples: [{ id: 1, values: {}, manual: {} }, { id: 2, values: {}, manual: {} }], elements: [{ included: true }],
	};
	app.numberInput = '32';
	assert.deepEqual(app.problemList.map((p) => p.field), ['count']);
	app.numberInput = '31';
	assert.deepEqual(app.problemList.map((p) => p.text), ['номер 31 уже у протокола от 28.11.2026', 'в «Количестве проб» 1, а проб 2']);
	// ссылка на тот протокол и свободный номер — под полем номера
	assert.deepEqual([app.twin.id, app.freeNumber], [1, 32]);
	app.setNumber('abc');
	assert.equal(app.protocol.number, 32, 'неверный номер в протокол не попадает');
});

test('протокол выдали во время правки: один запрос, правка остаётся, «Открыть для правки» её сохраняет', async () => {
	let issued = true;
	const app = page((method, url) => {
		if (method === 'PUT' && url === 'api/protocols/7') {
			return issued ? { status: 423, json: { message: 'Протокол выдан и закрыт для правок' } } : { json: { protocol: { id: 7, rev: 4, year: 2026, number: 31, fields: {}, samples: [], elements: [] } } };
		}
		if (method === 'POST' && url === 'api/protocols/7/reopen') {
			issued = false;
			return { json: { protocol: { id: 7, rev: 3, issued: false, issuesAt: null, firstPdfAt: null, number: 31, date: '28.11.2026', fields: { customer: '' }, texts: {}, samples: [], elements: [] } } };
		}
		return { json: {} };
	});
	const protocol = { id: 7, rev: 2, number: 31, date: '28.11.2026', fields: { customer: '' }, texts: {}, samples: [], elements: [], issued: false };
	app.savedCatalog = app.catalogJson;
	app.applyProtocol(protocol);
	app.protocol.fields.customer = 'Иванов';
	await app.flushSave();
	assert.deepEqual([app.save.state, app.save.conflict, app.protocol.issued, app.protocol.fields.customer], ['error', 'issued', true, 'Иванов']);
	assert.equal(app.calls.filter((c) => c.method === 'PUT' && c.url === 'api/protocols/7').length, 1);
	// выданный протокол не мешает уйти в другой: сохранять нечего, правка ждёт «Открыть для правки»
	assert.equal(await app.saveNow(), true);
	assert.equal(app.calls.filter((c) => c.method === 'PUT' && c.url === 'api/protocols/7').length, 1);
	await app.reopen();
	await app.flushSave();
	const put = app.calls.filter((c) => c.method === 'PUT').at(-1);
	assert.deepEqual([put.body.rev, put.body.protocol.fields.customer, app.save.state, app.save.conflict], [3, 'Иванов', 'saved', '']);
});

test('«Обновить значения из файла»: сначала показ без изменений протокола, «Применить» — отдельным запросом', async () => {
	const app = page((method, url, body) => {
		if (url === 'api/protocols/7/refresh' && !body.apply) return { json: { preview: true, changes: [{ label: 'A', element: 'Натрий', before: 1, after: 2 }], sources: [], missing: [], ambiguous: [], manual: [] } };
		if (url === 'api/protocols/7/refresh') return { json: { protocol: { id: 7, rev: 3, number: 31, fields: {}, texts: {}, samples: [], elements: [] }, changes: [], sources: [], missing: [], ambiguous: [], manual: [] } };
		if (url === 'api/protocols/7/samples') return { json: { protocol: { id: 7, rev: 4, number: 31, fields: {}, texts: {}, samples: [{ id: 1, values: {}, manual: {} }], elements: [] }, added: 1 } };
		if (url.startsWith('api/uploads/')) return { json: { upload: { id: 2 }, samples: [] } };
		return { json: {} };
	});
	app.savedCatalog = app.catalogJson;
	app.applyProtocol({ id: 7, rev: 2, number: 31, fields: {}, texts: {}, samples: [], elements: [] });
	await app.refreshValues();
	assert.deepEqual([app.refreshed.preview, app.protocolRev], [true, 2]);
	await app.applyRefresh();
	const applied = app.calls.filter((c) => c.url === 'api/protocols/7/refresh').map((c) => c.body.apply === true);
	assert.deepEqual([applied, app.refreshed.preview, app.protocolRev], [[false, true], false, 3]);

	app.uploadId = 2;
	app.uploadData = { samples: [{ row: 5 }, { row: 6 }] };
	app.picked = new Set([5]);
	await app.addToOpen();
	const add = app.calls.find((c) => c.url === 'api/protocols/7/samples');
	assert.deepEqual([plain(add.body), app.picked.size, app.protocol.samples.length], [{ uploadId: 2, rows: [5], rev: 3 }, 0, 1]);
});

test('под полем — что именно не так: число проб, пустой предъявитель, повтор номера', () => {
	const app = page();
	app.protocols = [{ id: 1, number: 31, year: 2026, date: '28.11.2026' }];
	app.protocol = {
		id: 2, number: 32, year: 2026, date: '29.11.2026', datesToCheck: false,
		fields: { customer: '', count: 'Один образец', received: '25.11.2026', analysed: '26.11.2026' },
		samples: [{ id: 1, values: {}, manual: {} }, { id: 2, values: {}, manual: {} }], elements: [{ included: true }],
	};
	app.numberInput = '31';
	assert.equal(app.fieldHint('count'), 'Здесь написано 1, а проб в протоколе 2. Исправьте текст или состав проб');
	assert.match(app.fieldHint('customer'), /^Не заполнено/);
	assert.match(app.fieldHint('number'), /^Этот номер уже у протокола от 28\.11\.2026/);
	assert.equal(app.fieldHint('received'), '');
	// плашка перед PDF: поле и что с ним не так
	assert.deepEqual(app.alertList.map((p) => p.line), [
		'Номер протокола: Этот номер уже у протокола от 28.11.2026: клиенты получат два протокола с одним номером',
		'2. Предъявитель образцов (заказчик): Не заполнено: в PDF будет пусто, в имени файла не будет фамилии',
		'3. Количество проб: Здесь написано 1, а проб в протоколе 2. Исправьте текст или состав проб',
	]);
	assert.equal(app.unprintable, null);
});

test('ручные правки после «Обновить из файла»: «Взять из файла» по одной и все сразу', () => {
	const app = page();
	app.protocol = { id: 7, samples: [{ id: 1, values: { Na: 0.3, Li: 1 }, manual: { Na: '0.26', Li: '2' } }], elements: [] };
	const na = { sampleId: 1, key: 'Na', label: 'A', element: 'Натрий' }, li = { sampleId: 1, key: 'Li', label: 'A', element: 'Литий' };
	app.refreshed = { manual: [na, li] };
	app.takeFile(na);
	assert.deepEqual([{ ...app.protocol.samples[0].manual }, app.refreshed.manual.length], [{ Li: '2' }, 1]);
	app.takeAllFiles();
	assert.deepEqual([{ ...app.protocol.samples[0].manual }, app.refreshed.manual.length], [{}, 0]);
});

test('элементы: «Выбрать все», «Снять все галки» и общая галка в шапке таблицы', () => {
	const app = page();
	app.protocol = { id: 1, samples: [], elements: [{ included: true }, { included: false }, { included: true }] };
	assert.deepEqual([app.allIncluded, app.someIncluded], [false, true]);
	app.setIncluded('all');
	assert.deepEqual([app.includedCount, app.allIncluded, app.someIncluded], [3, true, false]);
	app.setIncluded('none');
	assert.deepEqual([app.includedCount, app.allIncluded, app.someIncluded], [0, false, false]);
});

test('подтверждение окном страницы: «Закрыть для правок» спрашивает в своём окне, «Отмена» ничего не делает', async () => {
	const app = page((method, url) => (url === 'api/protocols/7/issue' ? { json: { protocol: { id: 7, rev: 3, number: 31, issued: true, fields: {}, texts: {}, samples: [], elements: [] } } } : { json: {} }));
	const shown = [];
	app.$refs = { dialog: { open: false, showModal() { this.open = true; shown.push(app.dialog.title); }, close() { this.open = false; } } };
	app.savedCatalog = app.catalogJson;
	app.applyProtocol({ id: 7, rev: 2, number: 31, date: '28.11.2026', fields: { customer: '' }, texts: {}, samples: [{ id: 1, values: {}, manual: {} }], elements: [{ included: true }] });
	const first = app.issueNow();
	await new Promise((r) => setTimeout(r, 5));
	assert.deepEqual([shown, app.dialog.ok, app.dialog.list.length > 0], [['Закрыть протокол № 31 для правок?'], 'Закрыть для правок', true]);
	app.answerDialog(false);
	await first;
	assert.deepEqual([app.calls.some((c) => c.url.endsWith('/issue')), app.dialog, app.$refs.dialog.open], [false, null, false]);
	const second = app.issueNow();
	await new Promise((r) => setTimeout(r, 5));
	app.answerDialog(true);
	await second;
	assert.deepEqual([app.calls.filter((c) => c.url === 'api/protocols/7/issue').length, app.protocol.issued], [1, true]);
});

test('ПДК правится в протоколе: отличие от справочника видно, справочник не меняется', () => {
	const app = page();
	app.catalog = [{ name: 'Железо', symbol: 'Fe', header: '', unit: 'мкг/л', pdk: '100', _id: 1 }];
	const fe = { name: 'Железо', symbol: 'Fe', pdk: '100', included: true };
	assert.equal(app.pdkChanged(fe), false);
	fe.pdk = '300';
	assert.deepEqual([app.pdkChanged(fe), app.pdkTitle(fe), app.catalog[0].pdk], [true, 'В этом протоколе своё ПДК; в справочнике: 100', '100']);
	app.pdkFromCatalog(fe);
	assert.deepEqual([fe.pdk, app.pdkChanged(fe)], ['100', false]);
	fe.pdk = '300';
	// элемента нет в справочнике — сравнивать не с чем
	assert.equal(app.pdkChanged({ symbol: 'Os', pdk: '5' }), false);
	const s = { values: { Fe: 250 }, manual: {} };
	assert.equal(app.cellClass(s, fe)['is-over'], false, 'превышение считается по ПДК протокола');
});

test('«Новый протокол» на вкладке протоколов: загрузка и пробы выбираются здесь же, номер года спрашивается', async () => {
	const app = page((method, url, body) => {
		if (url === 'api/uploads/5/samples') return { json: { upload: { id: 5 }, samples: [{ row: 2, mark: 'A1', protocols: [] }, { row: 3, mark: 'B2', protocols: [{ id: 1, number: 31 }] }] } };
		if (method === 'POST' && url === 'api/protocols') return { json: { protocol: { id: 9, rev: 1, number: body.number ?? 33, year: 2026, fields: {}, texts: {}, samples: [{ id: 1, values: {}, manual: {} }], elements: [] } } };
		if (url === 'api/protocols') return { json: { protocols: [], next: { year: 2026, number: 33, suggest: 32 }, trashCount: 0 } };
		return { json: {} };
	});
	app.uploads = [{ id: 5, name: 'a.xlsx' }];
	app.next = { year: 2026, number: 33, suggest: 32 };
	app.savedCatalog = app.catalogJson;
	await app.startNew();
	assert.deepEqual([app.newForm.open, app.newForm.uploadId, app.newSamples.length], [true, 5, 2]);
	app.newForm.query = 'b2';
	assert.deepEqual(app.newSamples.map((s) => s.mark), ['B2']);
	app.toggleNew(3);
	app.toggleNew(2);
	await app.createFromNew();
	const post = app.calls.find((c) => c.method === 'POST' && c.url === 'api/protocols');
	assert.deepEqual(plain(post.body), { uploadId: 5, rows: [2, 3] }, 'пробы в порядке файла, номер берёт сервер');
	assert.deepEqual([app.newForm.open, app.protocolId], [false, 9]);
});

test('ячейка и ПДК: запятая становится точкой', () => {
	const app = page();
	const s = { values: { Na: 0.256 }, manual: {} };
	app.setManual(s, { symbol: 'Na', header: '' }, '0,3');
	app.setManual(s, { symbol: 'Li', header: '' }, '< 0,03');
	assert.deepEqual({ ...s.manual }, { Na: '0.3', Li: '< 0.03' });
	const e = { pdk: ' 0,5 ' };
	app.normalizePdk(e);
	assert.equal(e.pdk, '0.5');
});

test('«Взять из файла» до «Применить» — только выбор, «Отмена» оставляет ручную правку', () => {
	const app = page();
	app.protocol = { id: 7, samples: [{ id: 1, values: { Na: 0.3 }, manual: { Na: '0.26' } }], elements: [] };
	const m = { sampleId: 1, key: 'Na', label: 'A', element: 'Натрий', value: '0.26', file: 0.3 };
	app.refreshed = { preview: true, manual: [m], changes: [] };
	app.takeFile(m);
	assert.deepEqual([m.take, app.protocol.samples[0].manual.Na], [true, '0.26'], 'до «Применить» правка на месте');
	app.refreshed = null;
	assert.equal(app.protocol.samples[0].manual.Na, '0.26');
});

test('убранные подряд пробы возвращаются одной кнопкой на свои места', () => {
	const app = page();
	const p = { id: 3, samples: ['A', 'B', 'C'].map((label, id) => ({ id, label, values: {}, manual: {} })), elements: [] };
	app.protocol = p;
	app.protocolId = 3;
	app.removeSample(0);
	app.removeSample(1);
	assert.deepEqual([p.samples.map((x) => x.label), app.toast.text], [['B'], 'Убрано проб из протокола: 2']);
	app.toast.undo();
	assert.deepEqual(p.samples.map((x) => x.label), ['A', 'B', 'C']);
});

test('даты 5 и 7 проверяются по отдельности', () => {
	const app = page();
	app.protocol = { id: 1, date: '', fields: { received: '25.11.2026', analysed: '26.11.2026' }, datesToCheck: ['received', 'analysed'], samples: [], elements: [] };
	app.setDate('received', '2026-11-27');
	assert.deepEqual([app.toCheck('received'), app.toCheck('analysed')], [false, true]);
	app.datesVerified();
	assert.equal(app.toCheck('analysed'), false);
});
