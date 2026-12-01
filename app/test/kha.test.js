// Протокол КХА без сервера: печать значений, разбор Excel, умолчания протокола, хранилище, раскладка PDF.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const ExcelJS = require('exceljs');
const shared = require('../public/kha-shared');
const { parseWorkbook } = require('../lib/kha/excel');
const { newProtocol, applyEdit, addSamples, refreshSamples, InputError } = require('../lib/kha/protocol');
const { openStore, ConflictError } = require('../lib/db');
const { openKhaStore, LockedError, ISSUE_AFTER_MS } = require('../lib/kha/store');
const { layoutProtocol, renderProtocol, MAX_PAGES } = require('../lib/kha/pdf');

const defaultsDir = path.join(__dirname, '..', 'defaults');
const fixture = fs.readFileSync(path.join(__dirname, 'fixtures', 'kha.xlsx'));
const catalog = JSON.parse(fs.readFileSync(path.join(defaultsDir, 'kha-elements.json'), 'utf8'));
const workbookOf = async (buffer = fixture) => {
	const workbook = new ExcelJS.Workbook();
	await workbook.xlsx.load(buffer);
	return workbook;
};
const parsed = async () => parseWorkbook(await workbookOf());
const uploadOf = (p, id = 1, name = 'kha.xlsx') => ({ meta: { id, name }, parsed: p });
const tempStore = (t) => {
	const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'plazma-kha-'));
	const store = openStore({ dataDir, defaultsDir });
	t.after(() => {
		store.close();
		fs.rmSync(dataDir, { recursive: true, force: true });
	});
	return { store, kha: openKhaStore({ db: store.db, defaultsDir }) };
};
const edit = (p) => ({ ...p, samples: p.samples.map((s) => ({ id: s.id, label: s.label, manual: s.manual })) });

test('печать значения как General в Excel: без хвостов, без экспоненты, текст как есть', () => {
	const cases = [
		[0.25600000000000001, '0.256'], [2.2100000000000002e-2, '0.0221'], [5.4e-4, '0.00054'], [1e-7, '0.0000001'], [6010, '6010'],
		[1 / 3, '0.3333333333'], [1.5e21, '1500000000000000000000'], [-2.5e-3, '-0.0025'], [' < 0.03 ', '< 0.03'], ['', null], [null, null], [NaN, null],
	];
	for (const [v, expected] of cases) assert.equal(shared.formatValue(v), expected, String(v));
});

test('ячейка протокола: правка, иначе файл, иначе «не опр.»; превышение ПДК только у чисел', () => {
	const fe = { symbol: 'Fe', header: '', pdk: '100' };
	assert.equal(shared.cellText({ values: { Fe: 620 }, manual: {} }, fe), '620');
	assert.equal(shared.cellText({ values: { Fe: 620 }, manual: { Fe: '62' } }, fe), '62');
	assert.equal(shared.cellText({ values: { Fe: null }, manual: {} }, fe), 'не опр.');
	assert.equal(shared.cellText({ values: { Iron: 5 }, manual: {} }, { ...fe, header: 'Iron' }), '5');
	assert.equal(shared.exceeds('620', '100'), true);
	assert.equal(shared.exceeds('99', '100'), false);
	assert.equal(shared.exceeds('< 1000', '100'), false);
	assert.equal(shared.exceeds('620', '-'), false);
	assert.equal(shared.exceeds('не опр.', '100'), false);
});

test('пробы по таблицам поровну, по 8 на ширину листа', () => {
	assert.deepEqual(shared.splitTables(1), [1]);
	assert.deepEqual(shared.splitTables(8), [8]);
	assert.deepEqual(shared.splitTables(9), [5, 4]);
	assert.deepEqual(shared.splitTables(10), [5, 5]);
	assert.deepEqual(shared.splitTables(17), [6, 6, 5]);
	assert.deepEqual(shared.splitTables(0), []);
});

test('«Количество проб»: число словом или цифрой сверяется с числом проб', () => {
	assert.equal(shared.countIn('Один образец. Не подкислен.'), 1);
	assert.equal(shared.countIn('Два образца. Не подкислены.'), 2);
	assert.equal(shared.countIn('12 образцов'), 12);
	assert.equal(shared.countIn('Образцы не подкислены'), null);
	// число берётся рядом со словом «образец» или «проба», объём и «пробирка» не считаются
	assert.equal(shared.countIn('Один образец в пробирке 10 мл'), 1);
	assert.equal(shared.countIn('Два образца по 15 мл'), 2);
	assert.equal(shared.countIn('10 мл, один образец'), 1);
	assert.equal(shared.countIn('двадцать пять проб'), 25);
	assert.equal(shared.countIn('10 пробирок'), null);
	const p = (count, samples) => ({ number: 1, date: '28.11.2026', fields: { customer: 'А', count, received: '25.11.2026', analysed: '26.11.2026' }, samples: Array(samples).fill({}), elements: [{ included: true }] });
	assert.deepEqual(shared.problems(p('Два образца.', 2)), []);
	assert.deepEqual(shared.problems(p('Два образца.', 3)).map((x) => x.field), ['count']);
	assert.deepEqual(shared.problems(p('', 1)).map((x) => x.field), ['count']);
	const empty = shared.problems({ number: null, date: '', fields: {}, samples: [], elements: [] }).map((x) => x.field);
	assert.deepEqual(empty, ['number', 'date', 'customer', 'count', 'received', 'analysed', 'samples', 'elements']);
});

test('имя PDF: дата протокола, фамилия предъявителя, номер и год', () => {
	assert.equal(shared.pdfName({ number: 31, year: 2026, date: '28.11.2026', fields: { customer: 'Иванов Е.В.' } }), '2026_11_28_Иванов_ПКХА_31_26');
	assert.equal(shared.pdfName({ number: 31, year: 2026, date: '28.11.2026', fields: { customer: '' } }), '2026_11_28_ПКХА_31_26');
});

test('Excel: первая вкладка, подписи без пробелов, пустые строки внизу — не пробы', async () => {
	const p = await parsed();
	assert.equal(p.sheet, 'Результаты');
	assert.equal(p.headers.length, 59);
	assert.deepEqual(p.headers.slice(0, 3), ['Li', 'Be', 'B']);
	// в столбце A ниже проб — номера строк 6, 7, 8 без значений
	assert.deepEqual(p.rows.map((r) => r.row), [2, 3, 4, 5, 6]);
	const first = p.rows[0];
	assert.equal(first.mark, '1П17.11.2026 Иванов И.И.');
	assert.deepEqual([first.values.Li, first.values.Be, first.values.Na], [1.2, '< 0.03', 0.256]);
	assert.deepEqual([p.duplicates, p.tooMany], [[], false]);
});

test('Excel: повтор подписи — первый столбец, пустая ячейка — null', async () => {
	const workbook = await workbookOf();
	const sheet = workbook.worksheets[0];
	sheet.getCell('C1').value = 'Li';
	sheet.getCell('D2').value = null;
	const p = parseWorkbook(workbook);
	assert.deepEqual(p.duplicates, ['Li']);
	assert.equal(p.rows[0].values.Li, 1.2);
	assert.equal(p.rows[0].values.B, null);
	assert.ok('B' in p.rows[0].values);
});

test('новый протокол: первый — поля образца, все элементы; следующий — из прошлого, кроме предъявителя и числа проб', async () => {
	const upload = uploadOf(await parsed());
	const first = newProtocol({ previous: null, catalog, upload, rows: [2], number: 31 });
	assert.equal(first.data.fields.sampleName, 'Вода в пробирке 10 мл. Маркировка');
	assert.deepEqual([first.data.fields.customer, first.data.fields.count, first.data.datesToCheck], ['', '', []]);
	assert.equal(first.data.elements.filter((e) => e.included).length, 59);
	assert.equal(first.data.texts.executor, 'И.О. Фамилия');
	assert.deepEqual(first.data.samples.map((s) => [s.id, s.mark, s.label]), [[1, '1П17.11.2026 Иванов И.И.', '1П17.11.2026 Иванов И.И.']]);

	const previous = {
		...first.data,
		fields: { ...first.data.fields, customer: 'Иванов И.И.', count: 'Один образец.', received: '25.11.2026', preparation: 'Разбавление' },
		texts: { ...first.data.texts, title: 'РЕЗУЛЬТАТЫ АНАЛИЗА (мг/кг)' },
		elements: first.data.elements.map((e) => ({ ...e, included: e.symbol !== 'Hg' })),
	};
	const next = newProtocol({ previous, catalog: [...catalog, { name: 'Осмий', symbol: 'Os', header: '', unit: 'мкг/л', pdk: '-' }], upload, rows: [3, 4], number: 32 });
	assert.deepEqual([next.data.fields.customer, next.data.fields.count], ['', '']);
	assert.deepEqual([next.data.fields.received, next.data.fields.preparation, next.data.datesToCheck], ['25.11.2026', 'Разбавление', ['received']]);
	// пустая в прошлом протоколе дата не подсвечивается: проверять нечего
	assert.equal(next.data.texts.title, 'РЕЗУЛЬТАТЫ АНАЛИЗА (мг/кг)');
	const included = (symbol) => next.data.elements.find((e) => e.symbol === symbol).included;
	// снятый в прошлом — снят; нового в справочнике нет в файле — снят
	assert.deepEqual([included('Hg'), included('Li'), included('Os')], [false, true, false]);
	assert.throws(() => newProtocol({ previous: null, catalog, upload, rows: [99], number: 1 }), InputError);
});

test('правка со страницы не меняет значения из файла; ручная правка остаётся после обновления из файла', async () => {
	const p1 = await parsed();
	const created = newProtocol({ previous: null, catalog, upload: uploadOf(p1), rows: [2, 3], number: 31 });
	const current = { number: 31, year: 2026, ...created.data };
	const input = edit(current);
	input.samples = [input.samples[1], { ...input.samples[0], label: '', manual: { Na: '0.26', Li: ' ' } }, { id: 99, label: 'чужая' }];
	input.samples[0].values = { Na: 'подмена' };
	const changed = applyEdit(current, { ...input, number: 33, date: '01.01.2027' });
	assert.deepEqual([changed.number, changed.year], [33, 2027]);
	assert.deepEqual(changed.data.samples.map((s) => s.id), [2, 1]);
	assert.equal(changed.data.samples[0].values.Na, 68.3);
	assert.deepEqual([changed.data.samples[1].label, changed.data.samples[1].manual], ['1П17.11.2026 Иванов И.И.', { Na: '0.26' }]);
	assert.throws(() => applyEdit(current, { ...input, number: 0 }), InputError);
	// ПДК — своя копия протокола: правка сохраняется, длина ограничена
	const ownPdk = applyEdit(current, { ...input, elements: input.elements.map((e) => (e.symbol === 'Fe' ? { ...e, pdk: '300' + 'x'.repeat(50) } : e)) });
	assert.equal(ownPdk.data.elements.find((e) => e.symbol === 'Fe').pdk, '300' + 'x'.repeat(27));

	// в новой загрузке у первой пробы другие натрий и литий
	const workbook = await workbookOf();
	workbook.worksheets[0].getCell('E2').value = 0.3;
	workbook.worksheets[0].getCell('B2').value = 1.5;
	const fresh = uploadOf(parseWorkbook(workbook), 2, 'new.xlsx');
	const after = { number: 33, year: 2027, ...changed.data };
	const loaded = [];
	const load = (id) => (loaded.push(id), id === 2 ? fresh : null);
	const { data, changes, missing, ambiguous, sources } = refreshSamples(after, [2, 1], load);
	assert.deepEqual(sources.map((x) => [x.label, x.from, x.to]), [['2П19.11.26 Петров П.', 'kha.xlsx, стр. 3', 'new.xlsx, стр. 3'], ['1П17.11.2026 Иванов И.И.', 'kha.xlsx, стр. 2', 'new.xlsx, стр. 2']]);
	const s1 = data.samples.find((s) => s.id === 1);
	assert.deepEqual([s1.values.Na, s1.values.Li, s1.manual.Na, s1.uploadId], [0.3, 1.5, '0.26', 2]);
	assert.deepEqual(changes.map((c) => [c.sampleId, c.key, c.element, c.before, c.after]), [[1, 'Li', 'Литий', 1.2, 1.5], [1, 'Na', 'Натрий', 0.256, 0.3]]);
	// ручная правка видна в отчёте с новым значением файла, даже когда значения файла не менялись
	const freshOnly = (id) => (id === 2 ? fresh : null);
	assert.deepEqual(refreshSamples(after, [2], freshOnly).manual.map((m) => [m.sampleId, m.key, m.value, m.file]), [[1, 'Na', '0.26', 0.3]]);
	assert.deepEqual(refreshSamples({ ...after, ...data }, [2], freshOnly).manual.map((m) => [m.label, m.element, m.value, m.file]),
		[['1П17.11.2026 Иванов И.И.', 'Натрий', '0.26', 0.3]]);
	assert.deepEqual([missing, ambiguous], [[], []]);
	assert.deepEqual(loaded, [2], 'все пробы нашлись в свежей загрузке — старую не читаем');

	// одна маркировка в двух строках: в своей загрузке проба берётся по строке, в чужой — не трогается
	const twins = await workbookOf();
	twins.worksheets[0].getCell('A3').value = '1П17.11.2026 Иванов И.И.';
	const own = uploadOf(parseWorkbook(twins), 5, 'twins.xlsx');
	const pair = { number: 1, year: 2026, ...newProtocol({ previous: null, catalog, upload: own, rows: [2, 3], number: 1 }).data };
	const same = refreshSamples(pair, [5], () => own);
	assert.deepEqual(same.data.samples.map((x) => [x.row, x.values.Na]), [[2, 0.256], [3, 68.3]]);
	const later = uploadOf(parseWorkbook(twins), 6, 'later.xlsx');
	const other = refreshSamples(pair, [6, 5], (id) => (id === 6 ? later : own));
	assert.deepEqual(other.data.samples.map((x) => [x.uploadId, x.row]), [[5, 2], [5, 3]]);
	assert.equal(other.ambiguous.length, 2);

	const more = addSamples(after, fresh, [2, 4]);
	assert.deepEqual([more.added, more.data.samples.map((s) => s.id)], [2, [2, 1, 3, 4]]);
	assert.equal(addSamples({ ...after, ...more.data }, fresh, [2]).added, 0);
});

test('хранилище: справочник по ревизии, счёт номеров по годам, загрузки с автоочисткой', async (t) => {
	const { kha } = tempStore(t);
	const s = kha.getSettings();
	assert.deepEqual([s.elements.length, s.elementsRev, s.counter], [59, 1, {}]);
	assert.equal(kha.saveElements([{ name: 'Литий', symbol: 'Li', extra: 'x' }], 1), 2);
	assert.deepEqual(kha.getSettings().elements, [{ name: 'Литий', symbol: 'Li', header: '', unit: '', pdk: '' }]);
	assert.throws(() => kha.saveElements([], 1), ConflictError);

	const p = await parsed();
	const a = kha.addUpload({ name: 'a.xlsx', xlsx: fixture, parsed: p });
	const b = kha.addUpload({ name: 'b.xlsx', xlsx: fixture, parsed: p });
	assert.deepEqual(kha.listUploads().map((u) => [u.id, u.current, u.sampleCount]), [[b.id, true, 5], [a.id, false, 5]]);
	assert.throws(() => kha.deleteUpload(b.id), ConflictError);
	assert.equal(kha.prune({ keepDays: 365, keepMb: 0 }), 1);
	assert.deepEqual(kha.listUploads().map((u) => u.id), [b.id]);

	assert.equal(kha.nextNumber(2026), null, 'в году ещё ничего — номер спрашивается');
	const created = kha.createProtocol({ number: 31, year: 2026, data: newProtocol({ previous: null, catalog, upload: kha.getUpload(b.id), rows: [2], number: 31 }).data });
	assert.equal(kha.nextNumber(2026), 32);
	// опечатка 310, исправленная на 31, счёт не сдвигает
	kha.updateProtocol(created.id, null, (cur) => applyEdit(cur, { ...edit(cur), number: 310 }));
	assert.equal(kha.nextNumber(2026), 311);
	kha.updateProtocol(created.id, null, (cur) => applyEdit(cur, { ...edit(cur), number: 31 }));
	assert.deepEqual([kha.nextNumber(2026), kha.getSettings().counter[2026]], [32, 32]);
	// номер, поставленный руками больше счёта, счёт продолжает
	kha.updateProtocol(created.id, null, (cur) => applyEdit(cur, { ...edit(cur), number: 40 }));
	assert.equal(kha.nextNumber(2026), 41);
	// дата в другом году счёт того года не заводит
	const moved = kha.updateProtocol(created.id, null, (cur) => applyEdit(cur, { ...edit(cur), date: '05.01.2027' }));
	kha.updateProtocol(created.id, null, (cur) => applyEdit(cur, { ...edit(cur), date: '28.11.2026' }));
	assert.deepEqual([moved.year, kha.nextNumber(2027)], [2027, null]);
	assert.throws(() => kha.updateProtocol(created.id, created.rev, (cur) => applyEdit(cur, edit(cur))), ConflictError);
	assert.equal(kha.lastProtocol().number, 40);
	// номер удалённого второй раз не выдаётся
	kha.deleteProtocol(created.id);
	assert.equal(kha.nextNumber(2026), 41);
	assert.deepEqual([kha.trashCount(), kha.listTrash().map((x) => x.number)], [1, [40]]);
	kha.restoreProtocol(created.id);
	assert.deepEqual([kha.trashCount(), kha.purgeProtocol(created.id)], [0, false], 'навсегда — только из корзины');
	const [item] = kha.listProtocols();
	assert.deepEqual([item.number, item.sampleCount, item.elementCount, item.marks, item.customer], [40, 1, 59, ['1П17.11.2026 Иванов И.И.'], '']);
});

test('выдача: через сутки после первого PDF правка и удаление закрыты, «Открыть для правки» снимает', async (t) => {
	const { kha } = tempStore(t);
	const upload = kha.addUpload({ name: 'a.xlsx', xlsx: fixture, parsed: await parsed() });
	const data = newProtocol({ previous: null, catalog, upload: kha.getUpload(upload.id), rows: [2], number: 1 }).data;
	const p = kha.createProtocol({ number: 1, year: 2026, data });
	const now = Date.now();
	kha.markPdf(p.id, now);
	kha.markPdf(p.id, now + 1000);
	const draft = kha.getProtocol(p.id, now + ISSUE_AFTER_MS - 1);
	assert.deepEqual([draft.issued, draft.issuesAt], [false, new Date(now + ISSUE_AFTER_MS).toISOString()]);
	const later = now + ISSUE_AFTER_MS;
	assert.equal(kha.getProtocol(p.id, later).issued, true);
	assert.throws(() => kha.updateProtocol(p.id, null, (cur) => applyEdit(cur, edit(cur)), later), LockedError);
	assert.throws(() => kha.deleteProtocol(p.id, later), LockedError);
	assert.ok(kha.reopen(p.id));
	assert.deepEqual([kha.getProtocol(p.id, later).issued, kha.getProtocol(p.id, later).issuesAt], [false, null]);
	assert.ok(kha.deleteProtocol(p.id, later));
	assert.deepEqual([kha.listProtocols().length, kha.getProtocol(p.id).deleted], [0, true]);
	assert.ok(kha.restoreProtocol(p.id));
	assert.equal(kha.listProtocols().length, 1);
});

test('автоочистка протоколов как у загрузок: старше срока и сверх места, последний живой остаётся, номера не повторяются', async (t) => {
	const { kha } = tempStore(t);
	const upload = kha.addUpload({ name: 'a.xlsx', xlsx: fixture, parsed: await parsed() });
	const data = newProtocol({ previous: null, catalog, upload: kha.getUpload(upload.id), rows: [2], number: 1 }).data;
	const [, , third] = [1, 2, 3].map((number) => kha.createProtocol({ number, year: 2026, data }));
	const now = Date.now();
	assert.equal(kha.pruneProtocols({ keepDays: 365, keepMb: 50, now }), 0);
	// через год старые стираются вместе с корзиной, но последний живой остаётся: из него новый берёт поля
	kha.deleteProtocol(third.id);
	assert.equal(kha.pruneProtocols({ keepDays: 365, keepMb: 50, now: now + 366 * 24 * 3600 * 1000 }), 2);
	assert.deepEqual([kha.listProtocols().map((p) => p.number), kha.trashCount(), kha.nextNumber(2026)], [[2], 0, 4]);
	// сверх места — от старых к новым
	kha.createProtocol({ number: 4, year: 2026, data });
	assert.equal(kha.pruneProtocols({ keepDays: 365, keepMb: 0, now }), 1);
	assert.deepEqual(kha.listProtocols().map((p) => p.number), [4]);
});


test('база схемы 5 получает таблицы КХА, данные моря целы, повторный старт безопасен', (t) => {
	const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'plazma-kha-'));
	t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }));
	const old = openStore({ dataDir, defaultsDir });
	old.db.exec('DROP TABLE kha_uploads; DROP TABLE kha_protocols; PRAGMA user_version = 5');
	const before = old.getSettings().elementsRev;
	old.close();
	for (let i = 0; i < 2; i++) {
		const store = openStore({ dataDir, defaultsDir });
		const kha = openKhaStore({ db: store.db, defaultsDir });
		const tables = store.db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((r) => r.name);
		assert.equal(store.db.prepare('PRAGMA user_version').get().user_version, 6);
		assert.ok(tables.includes('kha_uploads') && tables.includes('kha_protocols'));
		assert.equal(store.getSettings().elementsRev, before);
		assert.deepEqual([kha.getSettings().elements.length, kha.getSettings().elementsRev], [59, 1]);
		store.close();
	}
});

test('PDF: 59 элементов × 1 проба — 2 страницы, как в образце; сноски с подписью не отрываются от таблицы', async () => {
	const upload = uploadOf(await parsed());
	const p = { number: 31, year: 2026, ...newProtocol({ previous: null, catalog, upload, rows: [2], number: 31 }).data };
	Object.assign(p.fields, { customer: 'Иванов И.И.', count: 'Один образец.', received: '25.11.2026', analysed: '26.11.2026' });
	const pages = layoutProtocol(p);
	assert.equal(pages.length, 2);
	assert.equal(pages[0][0].kind, 'title');
	// вторая страница начинается с шапки таблицы, в конце — строки и сноски вместе
	assert.equal(pages[1][0].kind, 'table-head');
	assert.deepEqual(pages[1].slice(-3).map((b) => b.kind), ['row', 'row', 'end']);
	const rows = pages.flat().filter((b) => b.kind === 'row');
	assert.equal(rows.length, 59);
	for (const page of pages) for (const b of page) assert.ok(b.y + b.h <= 841.89 - 24 - 18 + 0.01, `${b.kind} в поле колонтитула`);
});

test('PDF: 10 проб — две таблицы по 5, у каждой своя шапка; снятые элементы не печатаются', async () => {
	const workbook = await workbookOf();
	const sheet = workbook.worksheets[0];
	for (let i = 0; i < 5; i++) {
		sheet.getRow(7 + i).values = sheet.getRow(2 + i).values;
		sheet.getCell(7 + i, 1).value = `${i + 6}П29.11.2026 Тестов Т.Т.`;
	}
	const upload = uploadOf(parseWorkbook(workbook));
	const p = { number: 32, year: 2026, ...newProtocol({ previous: null, catalog, upload, rows: [2, 3, 4, 5, 6, 7, 8, 9, 10, 11], number: 32 }).data };
	p.elements.forEach((e, i) => (e.included = i < 10));
	const blocks = layoutProtocol(p).flat();
	assert.equal(blocks.filter((b) => b.kind === 'sample').length, 10);
	assert.equal(blocks.filter((b) => b.kind === 'row').length, 20);
	// у каждой таблицы своя шапка; таблица, перешедшая на новую страницу, повторяет её там
	const pages = layoutProtocol(p);
	for (const page of pages) {
		const firstRow = page.findIndex((b) => b.kind === 'row');
		if (firstRow >= 0) assert.equal(page[firstRow - 1].kind, 'table-head');
	}
	assert.ok(blocks.filter((b) => b.kind === 'table-head').length >= 2);
});

test('PDF: длинные тексты и слова без пробелов не множат страницы и не съедают память', async () => {
	const upload = uploadOf(await parsed());
	const p = { number: 1, year: 2026, ...newProtocol({ previous: null, catalog, upload, rows: [2, 3], number: 1 }).data };
	Object.assign(p.texts, {
		lab: 'a\n'.repeat(1000), pdkTitle: 'ПДК '.repeat(125), footnotes: ('сноска '.repeat(50) + '\n').repeat(10), org: 'Я'.repeat(500), executor: 'И'.repeat(500),
	});
	Object.assign(p.fields, { method: 'Н'.repeat(2000), sampleName: 'слово '.repeat(80), customer: 'Ф'.repeat(500) });
	p.elements = p.elements.map((e) => ({ ...e, name: 'Ж'.repeat(150), unit: 'u'.repeat(30) }));
	p.samples = p.samples.map((s) => ({ ...s, label: 'М'.repeat(500) }));
	const started = Date.now(), heap = process.memoryUsage().heapUsed;
	const pages = layoutProtocol(p);
	assert.ok(pages.length <= 4, `страниц ${pages.length}`);
	for (const page of pages) for (const b of page) assert.ok(b.y + b.h <= 841.89 - 24 - 18 + 0.01, `${b.kind} в поле колонтитула`);
	const pdf = await renderProtocol(p);
	assert.equal(pdf.toString('latin1').match(/\/Type \/Page\b/g).length, pages.length);
	assert.ok(Date.now() - started < 5000, 'не дольше 5 с');
	assert.ok(process.memoryUsage().heapUsed - heap < 150 * 1024 * 1024, 'память в пределах');
});

test('PDF: 40 проб × 100 элементов укладываются в лимит страниц', async () => {
	const workbook = await workbookOf();
	const sheet = workbook.worksheets[0];
	for (let i = 0; i < 40; i++) {
		sheet.getRow(2 + i).values = sheet.getRow(2 + (i % 5)).values;
		sheet.getCell(2 + i, 1).value = `${i + 1}П29.11.2026 Тестов Т.Т.`;
	}
	const upload = uploadOf(parseWorkbook(workbook));
	const many = [...catalog, ...catalog.slice(0, 41).map((e) => ({ ...e, symbol: e.symbol + '2', header: e.symbol }))];
	const p = { number: 1, year: 2026, ...newProtocol({ previous: null, catalog: many, upload, rows: upload.parsed.rows.map((r) => r.row), number: 1 }).data };
	assert.deepEqual([p.samples.length, p.elements.filter((e) => e.included).length], [40, 100]);
	const pages = layoutProtocol(p);
	assert.ok(pages.length <= MAX_PAGES, `страниц ${pages.length}`);
	assert.ok((await renderProtocol(p)).length > 0);
});
