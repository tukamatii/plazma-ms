const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');
const { openStore, ConflictError } = require('../lib/db');

const defaultsDir = path.join(__dirname, '..', 'defaults');
const fixture = fs.readFileSync(path.join(__dirname, 'fixtures', 'results.xlsx'));
const tempDir = (t) => {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'plazma-test-'));
	t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
	return dir;
};
const open = (t, dataDir = tempDir(t)) => {
	const store = openStore({ dataDir, defaultsDir });
	t.after(() => store.close());
	return store;
};

test('новая база берёт настройки из defaults', (t) => {
	const store = open(t);
	const { elements, common, elementsRev, commonRev } = store.getSettings();
	assert.equal(elements.length, 63);
	assert.equal(common.markRow, '4');
	assert.equal(elementsRev, 1);
	assert.equal(commonRev, 1);
	assert.equal(store.currentUploadId(), null);
	assert.ok(store.check());
});

const NUTRIENTS = ['NO<sub>3</sub><sup>-</sup> (нитраты)', 'NO<sub>2</sub><sup>-</sup> (нитриты)', 'NH<sub>4</sub><sup>+</sup> (аммоний)'];
const namesAfter = (elements, col) => {
	const at = elements.findIndex((e) => e.col === col);
	return elements.slice(at + 1, at + 4).map((e) => e.name);
};

test('нитрат, нитрит и аммоний в новой базе — после фосфата, повторный старт без дублей', (t) => {
	const dataDir = tempDir(t);
	openStore({ dataDir, defaultsDir }).close();
	const store = open(t, dataDir);
	const { elements, elementsRev } = store.getSettings();
	assert.deepEqual(namesAfter(elements, 'BL'), NUTRIENTS);
	assert.equal(elements.length, 63);
	assert.equal(elementsRev, 1);
});

test('строки нитратов, добавленные в 2.2.0-rc без флага, один раз получают «пусто — не в PDF»', (t) => {
	const dataDir = tempDir(t);
	let store = openStore({ dataDir, defaultsDir });
	const s = store.getSettings();
	store.saveSettings({ elements: s.elements.map((e) => ({ ...e, optional: '' })), elementsRev: s.elementsRev });
	store.db.prepare("DELETE FROM settings WHERE key = 'nutrients-optional'").run();
	store.close();
	store = openStore({ dataDir, defaultsDir });
	const after = store.getSettings();
	assert.equal(after.elements.length, 63);
	assert.deepEqual(after.elements.filter((e) => e.optional === '1').map((e) => e.col), ['BN', 'BO', 'BP']);
	assert.equal(after.elementsRev, s.elementsRev + 2);
	// снятый специалистом флаг не возвращается
	store.saveSettings({ elements: after.elements.map((e) => ({ ...e, optional: '' })), elementsRev: after.elementsRev });
	store.close();
	store = open(t, dataDir);
	assert.equal(store.getSettings().elements.filter((e) => e.optional === '1').length, 0);
});

test('нитрат, нитрит и аммоний добавляются в сохранённые элементы один раз', (t) => {
	const dataDir = tempDir(t);
	let store = openStore({ dataDir, defaultsDir });
	const s = store.getSettings();
	// база 2.1.0: строк нет, метки нет; нитрат специалист уже завёл сам на BN4
	const old = s.elements.filter((e) => !['BN', 'BO', 'BP'].includes(e.col));
	old.push({ ...old[0], name: 'Нитраты свои', col: 'bn' });
	store.saveSettings({ elements: old, elementsRev: s.elementsRev });
	store.db.prepare("DELETE FROM settings WHERE key IN ('nutrients-added', 'nutrients-optional')").run();
	store.close();

	store = openStore({ dataDir, defaultsDir });
	let { elements, elementsRev } = store.getSettings();
	assert.equal(elements.length, 63);
	assert.deepEqual(namesAfter(elements, 'BL').slice(0, 2), NUTRIENTS.slice(1));
	assert.equal(elements.filter((e) => e.col.toUpperCase() === 'BN').length, 1);
	assert.deepEqual(elements.filter((e) => ['BN', 'BO', 'BP'].includes(e.col.toUpperCase())).map((e) => e.optional), ['1', '1', '1']);
	assert.equal(elementsRev, s.elementsRev + 2);

	// удалённую специалистом строку не возвращаем
	store.saveSettings({ elements: elements.filter((e) => e.col !== 'BO'), elementsRev });
	store.close();
	store = open(t, dataDir);
	assert.equal(store.getSettings().elements.length, 62);
});

test('настройки: rev растёт, устаревший rev — конфликт без записи', (t) => {
	const store = open(t);
	const s = store.getSettings();
	const revs = store.saveSettings({ common: { ...s.common, pribor: 'ICP-MS' }, commonRev: s.commonRev });
	assert.deepEqual(revs, { commonRev: 2, elementsRev: 1 });
	assert.throws(
		() => store.saveSettings({ common: { ...s.common, pribor: 'другой' }, commonRev: 2, elements: [], elementsRev: 0 }),
		(e) => e instanceof ConflictError && e.part === 'elements',
	);
	assert.equal(store.getSettings().common.pribor, 'ICP-MS');
	assert.equal(store.getSettings().elements.length, 63);
});

test('значащие цифры элемента сохраняются', (t) => {
	const store = open(t);
	const s = store.getSettings();
	store.saveSettings({ elements: [{ ...s.elements[0], digits: '3' }, { name: 'Без цифр' }], elementsRev: s.elementsRev });
	const [first, second] = store.getSettings().elements;
	assert.equal(first.digits, '3');
	assert.equal(second.digits, '');
});

test('настройки чистятся: лишние поля, длина, число элементов', (t) => {
	const store = open(t);
	store.saveSettings({ elements: Array.from({ length: 600 }, () => ({ name: 'x'.repeat(900), evil: 1 })), elementsRev: 1 });
	const { elements } = store.getSettings();
	assert.equal(elements.length, 500);
	assert.equal(elements[0].name.length, 500);
	assert.equal(elements[0].evil, undefined);
});

test('загрузки: текущая — последняя, её не удалить, правки уходят каскадом', (t) => {
	const store = open(t);
	const a = store.addUpload({ name: 'a.xlsx', xlsx: fixture });
	store.saveEdits(a.id, [{ mark: 'M1', number: null, zakaz4ik: 'Иванов', dateOtb: null, obem: null, selected: false }]);
	const b = store.addUpload({ name: 'b\u0007.xlsx', xlsx: fixture, marks: ['M1'] });
	assert.equal(b.name, 'b.xlsx');
	assert.equal(store.currentUploadId(), b.id);
	assert.deepEqual(store.listUploads().map((u) => [u.id, u.current]), [[b.id, true], [a.id, false]]);
	assert.ok(store.getUploadXlsx(a.id).equals(fixture));
	assert.equal(store.getEdits(b.id).get('M1').zakaz4ik, 'Иванов');

	assert.throws(() => store.deleteUpload(b.id), ConflictError);
	assert.equal(store.deleteUpload(a.id), true);
	assert.equal(store.getUploadMeta(a.id), null);
	assert.equal(store.db.prepare('SELECT count(*) AS n FROM sample_edits WHERE upload_id = ?').get(a.id).n, 0);
});

test('правки: только отличия, пустая правка удаляется', (t) => {
	const store = open(t);
	const { id } = store.addUpload({ name: 'a.xlsx', xlsx: fixture });
	store.saveEdits(id, [{ mark: 'M1', number: null, zakaz4ik: null, dateOtb: null, obem: '90', selected: true }]);
	assert.deepEqual(store.getEdits(id).get('M1'), { number: null, zakaz4ik: null, dateOtb: null, obem: '90', comment: null, compareUpload: null, compareMark: null, selected: true });
	store.saveEdits(id, [{ mark: 'M1', number: null, zakaz4ik: null, dateOtb: null, obem: null, selected: false }]);
	assert.equal(store.getEdits(id).size, 0);
});

test('отступ из старых порогов не хранится', (t) => {
	const store = open(t);
	const s = store.getSettings();
	store.saveSettings({ elements: s.elements.map((e, i) => (i === 0 ? { ...e, margin: '10' } : e)), elementsRev: s.elementsRev });
	assert.ok(!('margin' in store.getSettings().elements[0]));
});

test('снимок: пороги прошлой загрузки не заменяются текущими', (t) => {
	const store = open(t);
	const setMax = (max) => {
		const s = store.getSettings();
		store.saveSettings({ elements: s.elements.map((e, i) => (i === 0 ? { ...e, max } : e)), elementsRev: s.elementsRev });
	};
	setMax('25');
	const a = store.addUpload({ name: 'a.xlsx', xlsx: fixture });
	store.addUpload({ name: 'b.xlsx', xlsx: fixture });
	setMax('12');
	assert.equal(store.settingsFor(a.id).elements[0].max, '25');
	assert.equal(store.settingsFor(a.id, 'current').elements[0].max, '12');
});

test('переход схемы: сбой посреди — откат целиком, база прежней версии', (t) => {
	const dataDir = tempDir(t);
	const store = openStore({ dataDir, defaultsDir });
	store.addUpload({ name: 'a.xlsx', xlsx: fixture });
	// база версии 1 без таблицы правок: добавить sample_count получится, колонки правок — нет
	store.db.exec('DROP TABLE sample_edits; ALTER TABLE uploads DROP COLUMN sample_count; PRAGMA user_version = 1');
	store.close();
	assert.throws(() => openStore({ dataDir, defaultsDir }));
	const db = new DatabaseSync(path.join(dataDir, 'plazma.db'));
	t.after(() => db.close());
	assert.equal(db.prepare('PRAGMA user_version').get().user_version, 1);
	assert.ok(!db.prepare('PRAGMA table_info(uploads)').all().some((c) => c.name === 'sample_count'));
});

test('отметка для выгрузки: по умолчанию нет, в следующую загрузку не переходит, переход 4 → 5 снимает все', (t) => {
	const dataDir = tempDir(t);
	let store = openStore({ dataDir, defaultsDir });
	const a = store.addUpload({ name: 'a.xlsx', xlsx: fixture, marks: ['M1', 'M2'] });
	store.saveEdits(a.id, [{ mark: 'M1', obem: '90', selected: true }, { mark: 'M2', selected: true }]);
	assert.deepEqual([store.getEdits(a.id).get('M1').selected, store.getEdits(a.id).get('M2').selected], [true, true]);
	const b = store.addUpload({ name: 'b.xlsx', xlsx: fixture, marks: ['M1', 'M2'] });
	// правка M1 перешла, отметка — нет; у M2 только отметка — строки нет вовсе
	assert.deepEqual([store.getEdits(b.id).get('M1').obem, store.getEdits(b.id).get('M1').selected, store.getEdits(b.id).has('M2')], ['90', false, false]);
	// база 2.2.0-rc.14: колонки selected нет, skip = 0 значило «в выгрузке»
	store.db.exec('ALTER TABLE sample_edits DROP COLUMN selected; PRAGMA user_version = 4');
	store.close();
	store = open(t, dataDir);
	assert.equal(store.db.prepare('PRAGMA user_version').get().user_version, 5);
	assert.deepEqual([store.getEdits(a.id).get('M1').obem, store.getEdits(a.id).get('M1').selected], ['90', false]);
});

test('правки: заключение до 2000 символов, сравнение; переходят в следующую загрузку', (t) => {
	const store = open(t);
	const a = store.addUpload({ name: 'a.xlsx', xlsx: fixture });
	const comment = 'Снизить дозировку калия.\n' + 'x'.repeat(3000);
	store.saveEdits(a.id, [{ mark: 'M1', comment, compareUpload: '7', compareMark: 'M0', selected: false }]);
	const edit = store.getEdits(a.id).get('M1');
	assert.equal(edit.comment.length, 2000);
	assert.deepEqual([edit.compareUpload, edit.compareMark], ['7', 'M0']);
	const b = store.addUpload({ name: 'b.xlsx', xlsx: fixture, marks: ['M1'] });
	assert.equal(store.getEdits(b.id).get('M1').comment, edit.comment);
});

test('переход схемы 3 → 5: столбцы заключения и сравнения, правки целы', (t) => {
	const dataDir = tempDir(t);
	let store = openStore({ dataDir, defaultsDir });
	const { id } = store.addUpload({ name: 'a.xlsx', xlsx: fixture });
	store.saveEdits(id, [{ mark: 'M1', obem: '90', selected: false }]);
	for (const column of ['comment', 'compareUpload', 'compareMark']) store.db.exec(`ALTER TABLE sample_edits DROP COLUMN ${column}`);
	store.db.exec('PRAGMA user_version = 3');
	store.close();
	store = open(t, dataDir);
	assert.equal(store.db.prepare('PRAGMA user_version').get().user_version, 5);
	assert.deepEqual(store.getEdits(id).get('M1'), { number: null, zakaz4ik: null, dateOtb: null, obem: '90', comment: null, compareUpload: null, compareMark: null, selected: false });
	store.saveEdits(id, [{ mark: 'M1', obem: '90', comment: 'ok', selected: false }]);
	assert.equal(store.getEdits(id).get('M1').comment, 'ok');
});

test('шапка PDF и разделы сохраняются в настройках', (t) => {
	const store = open(t);
	const s = store.getSettings();
	assert.deepEqual([s.common.header, s.common.title], ['', '']);
	store.saveSettings({
		common: { ...s.common, header: 'ООО «Плазма-МС»\nтел. 123', title: 'Анализ воды' }, commonRev: s.commonRev,
		elements: [{ name: 'Макро', kind: 'section' }, s.elements[0]], elementsRev: s.elementsRev,
	});
	const after = store.getSettings();
	assert.deepEqual([after.common.header, after.common.title], ['ООО «Плазма-МС»\nтел. 123', 'Анализ воды']);
	assert.deepEqual(after.elements.map((e) => e.kind), ['section', '']);
});

test('снимок: предыдущая загрузка замораживает настройки при смене файла', (t) => {
	const store = open(t);
	const a = store.addUpload({ name: 'a.xlsx', xlsx: fixture });
	assert.equal(store.settingsFor(a.id).mode, 'live');

	let s = store.getSettings();
	store.saveSettings({ common: { ...s.common, pribor: 'старый' }, commonRev: s.commonRev });
	const b = store.addUpload({ name: 'b.xlsx', xlsx: fixture });
	s = store.getSettings();
	store.saveSettings({ common: { ...s.common, pribor: 'новый' }, commonRev: s.commonRev });

	assert.equal(store.getUploadMeta(a.id).hasSnapshot, true);
	assert.equal(store.getUploadMeta(b.id).hasSnapshot, false);
	assert.deepEqual([store.settingsFor(a.id).mode, store.settingsFor(a.id).common.pribor], ['snapshot', 'старый']);
	assert.deepEqual([store.settingsFor(a.id, 'current').mode, store.settingsFor(a.id, 'current').common.pribor], ['current', 'новый']);
	assert.equal(store.settingsFor(b.id, 'snapshot').mode, 'live');
});

test('снимок: общие поля архива правятся только у него', (t) => {
	const store = open(t);
	const a = store.addUpload({ name: 'a.xlsx', xlsx: fixture });
	const b = store.addUpload({ name: 'b.xlsx', xlsx: fixture });
	const c = store.addUpload({ name: 'c.xlsx', xlsx: fixture });
	const before = store.settingsFor(a.id);
	assert.equal(before.commonRev, 0);

	const rev = store.saveSnapshotCommon(a.id, { date: '25.11.2026', dataAnalize: '21.11.2026', pribor: 'x'.repeat(600), markRow: '9', extra: 1 }, 0);
	assert.equal(rev, 1);
	const after = store.settingsFor(a.id);
	assert.deepEqual(after.common, { ...before.common, date: '25.11.2026', dataAnalize: '21.11.2026', pribor: 'x'.repeat(500) });
	assert.deepEqual(after.elements, before.elements);
	assert.equal(after.commonRev, 1);
	assert.deepEqual(store.settingsFor(b.id).common, before.common);
	assert.deepEqual(store.getSettings().common, before.common);
	assert.equal(store.settingsFor(a.id, 'current').common.pribor, before.common.pribor);

	assert.throws(() => store.saveSnapshotCommon(a.id, { pribor: 'другой' }, 0), (e) => e instanceof ConflictError && e.part === 'archiveCommon');
	assert.equal(store.settingsFor(a.id).common.pribor, 'x'.repeat(500));
	assert.throws(() => store.saveSnapshotCommon(c.id, { pribor: 'другой' }, 0), (e) => e instanceof ConflictError && e.part === 'current');
	assert.equal(store.saveSnapshotCommon(999, { pribor: 'другой' }, 0), null);
});

test('автоочистка: по сроку и объёму, текущая остаётся, файл уменьшается', (t) => {
	const dataDir = tempDir(t);
	const store = open(t, dataDir);
	const big = Buffer.alloc(2 * 1024 * 1024, 1);
	const ids = [1, 2, 3, 4].map((n) => store.addUpload({ name: `${n}.xlsx`, xlsx: big }).id);
	const file = path.join(dataDir, 'plazma.db');
	const before = fs.statSync(file).size;

	assert.equal(store.prune({ keepDays: 365, keepMb: 5 }), 2);
	assert.deepEqual(store.listUploads().map((u) => u.id), [ids[3], ids[2]]);
	assert.ok(fs.statSync(file).size < before - 3 * 1024 * 1024);

	assert.equal(store.prune({ keepDays: 0, keepMb: 50, now: Date.now() + 1000 }), 1);
	assert.deepEqual(store.listUploads().map((u) => u.id), [ids[3]]);
	assert.equal(store.prune({ keepDays: 0, keepMb: 0, now: Date.now() + 1000 }), 0);
});

test('пустое сохранение ничего не меняет, правки переносятся только для маркировок нового файла', (t) => {
	const store = open(t);
	assert.deepEqual(store.saveSettings({}), { commonRev: 1, elementsRev: 1 });
	const a = store.addUpload({ name: 'a.xlsx', xlsx: fixture });
	store.saveEdits(a.id, ['M1', 'M2'].map((mark) => ({ mark, number: null, zakaz4ik: mark, dateOtb: null, obem: null, selected: false })));
	const b = store.addUpload({ name: 'b.xlsx', xlsx: fixture, marks: ['M2', 'M3'] });
	assert.deepEqual([...store.getEdits(b.id).keys()], ['M2']);
	assert.equal(store.getEdits(a.id).size, 2);
	assert.equal(store.getUploadXlsx(999), null);
	assert.equal(store.deleteUpload(999), false);
});

test('номера отчётов: по порядку проб, закреплены за маркировкой, свой счёт на год', (t) => {
	const store = open(t);
	const a = store.addUpload({ name: 'a.xlsx', xlsx: fixture, marks: ['M1', 'M2', 'M1'], year: 2026 });
	assert.deepEqual([...store.getNumbers(a.id)], [['M1', '001-26'], ['M2', '002-26']]);
	store.assignNumbers(a.id, ['M1', 'M2'], 2026);
	assert.equal(store.getNumbers(a.id).size, 2);

	const b = store.addUpload({ name: 'b.xlsx', xlsx: fixture, marks: ['M2', 'M3'], year: 2026 });
	assert.deepEqual([...store.getNumbers(b.id)], [['M2', '002-26'], ['M3', '003-26']]);
	const c = store.addUpload({ name: 'c.xlsx', xlsx: fixture, marks: ['M4'], year: 2027 });
	assert.deepEqual([...store.getNumbers(c.id)], [['M4', '001-27']]);
	store.assignNumbers(c.id, ['M5'], 2026);
	assert.equal(store.getNumbers(c.id).get('M5'), '004-26');

	store.deleteUpload(a.id);
	assert.equal(store.db.prepare('SELECT count(*) AS n FROM sample_numbers WHERE upload_id = ?').get(a.id).n, 0);

	store.setCounter(2026, 3);
	assert.deepEqual(store.getCounter(), { 2026: 3, 2027: 2 });
	const d = store.addUpload({ name: 'd.xlsx', xlsx: fixture, marks: ['M6'], year: 2026 });
	assert.equal(store.getNumbers(d.id).get('M6'), '003-26');
});

test('первый номер при загрузке: новые маркировки с него, перенесённые сохраняют свой', (t) => {
	const store = open(t);
	const a = store.addUpload({ name: 'a.xlsx', xlsx: fixture, marks: ['M1', 'M2'], year: 2026 });
	const b = store.addUpload({ name: 'b.xlsx', xlsx: fixture, marks: ['M2', 'M3', 'M4', 'M3'], year: 2026, first: 250 });
	assert.deepEqual([...store.getNumbers(b.id)], [['M2', '002-26'], ['M3', '250-26'], ['M4', '251-26']]);
	assert.equal(store.getCounter()[2026], 252);
	const c = store.addUpload({ name: 'c.xlsx', xlsx: fixture, marks: ['M5'], year: 2026 });
	assert.equal(store.getNumbers(c.id).get('M5'), '252-26');
	store.addUpload({ name: 'd.xlsx', xlsx: fixture, marks: [], year: 2026, first: 400 });
	assert.equal(store.getCounter()[2026], 400);
	assert.equal(store.getNumbers(a.id).get('M1'), '001-26');
});

test('перенумерация: подряд с первого, ручные номера заменяются, удалённым номер не меняется', (t) => {
	const store = open(t);
	const { id } = store.addUpload({ name: 'a.xlsx', xlsx: fixture, marks: ['M1', 'M2', 'M3'], year: 2026 });
	store.saveEdits(id, [{ mark: 'M1', number: '999-26', zakaz4ik: 'Иванов' }]);
	// M2 удалена: на сервер приходят только маркировки оставшихся проб
	const range = store.renumberUpload(id, ['M3', 'M1'], 2026, 240);
	assert.deepEqual(range, { first: 240, last: 241, next: 242 });
	assert.deepEqual(Object.fromEntries(store.getNumbers(id)), { M1: '241-26', M2: '002-26', M3: '240-26' });
	const edit = store.getEdits(id).get('M1');
	assert.deepEqual([edit.number, edit.zakaz4ik], [null, 'Иванов']);
	assert.equal(store.getCounter()[2026], 242);
	assert.deepEqual(store.renumberUpload(id, [], 2026, 10), { first: 10, last: 9, next: 10 });
	assert.equal(store.getCounter()[2026], 10);
});

test('выданные номера: диапазон года, без своей загрузки, номер — с последней загрузкой', (t) => {
	const store = open(t);
	const a = store.addUpload({ name: 'a.xlsx', xlsx: fixture, marks: ['M1', 'M2', 'M3'], year: 2026, first: 250 });
	const b = store.addUpload({ name: 'b.xlsx', xlsx: fixture, marks: ['M2', 'M4'], year: 2026 });
	store.addUpload({ name: 'c.xlsx', xlsx: fixture, marks: ['M9'], year: 2025, first: 251 });
	const all = store.takenNumbers(2026, 251, 99999);
	assert.equal(all.count, 3);
	assert.deepEqual(all.taken.map((x) => [x.number, x.uploadId]), [['251-26', b.id], ['252-26', a.id], ['253-26', b.id]]);
	assert.equal(all.taken[0].name, 'b.xlsx');
	// 251-26 перенесён в b из a: без b он всё равно выдан в a
	assert.deepEqual(store.takenNumbers(2026, 251, 253, b.id).taken.map((x) => [x.number, x.uploadId]), [['251-26', a.id], ['252-26', a.id]]);
	assert.equal(store.takenNumbers(2026, 300, 400).count, 0);
});

test('схема 2 из 2.2.0-rc дополняется номерами, счёт продолжает номер из rep.json', (t) => {
	const dataDir = tempDir(t);
	const old = openStore({ dataDir, defaultsDir });
	const { id } = old.addUpload({ name: 'a.xlsx', xlsx: fixture });
	old.deleteSample(id, 7, 'M1');
	old.db.exec("DROP TABLE sample_numbers; DELETE FROM settings WHERE key = 'counter'; PRAGMA user_version = 2;");
	old.close();
	writeLegacy(dataDir, { 'rep.json': JSON.stringify({ number: ' 239-26 ' }) });

	const store = open(t, dataDir);
	assert.equal(store.db.prepare('PRAGMA user_version').get().user_version, 5);
	assert.deepEqual([...store.getDeleted(id)], [[7, 'M1']]);
	store.assignNumbers(id, ['M1', 'M2'], 2026);
	assert.deepEqual([...store.getNumbers(id).values()], ['240-26', '241-26']);
});

test('битый rep.json — счёт с 001', (t) => {
	const dataDir = tempDir(t);
	open(t, dataDir).db.exec("DELETE FROM settings WHERE key = 'counter'");
	writeLegacy(dataDir, { 'rep.json': '{' });
	const store = open(t, dataDir);
	const { id } = store.addUpload({ name: 'a.xlsx', xlsx: fixture, marks: ['M1'], year: 2026 });
	assert.equal(store.getNumbers(id).get('M1'), '001-26');
});

test('удалённые пробы: по строке, не переходят в новую загрузку, уходят с загрузкой', (t) => {
	const store = open(t);
	const a = store.addUpload({ name: 'a.xlsx', xlsx: fixture, marks: ['M1', 'M2'] });
	assert.equal(a.sampleCount, 2);
	store.deleteSample(a.id, 7, 'M1');
	store.deleteSample(a.id, 8, 'M2');
	store.deleteSample(a.id, 8, 'M2-новая');
	assert.deepEqual([...store.getDeleted(a.id)], [[7, 'M1'], [8, 'M2-новая']]);
	store.restoreSample(a.id, 7);
	assert.deepEqual([...store.getDeleted(a.id)], [[8, 'M2-новая']]);
	store.setSampleCount(a.id, 1);
	assert.equal(store.getUploadMeta(a.id).sampleCount, 1);

	const b = store.addUpload({ name: 'b.xlsx', xlsx: fixture, marks: ['M2'] });
	assert.equal(store.getDeleted(b.id).size, 0);
	assert.deepEqual(store.listUploads().map((u) => u.sampleCount), [1, 1]);
	store.deleteUpload(a.id);
	assert.equal(store.db.prepare('SELECT count(*) AS n FROM deleted_samples').get().n, 0);
});

test('схема 1 переходит в 5 без потерь, повторный старт ничего не меняет', (t) => {
	const dataDir = tempDir(t);
	const { DatabaseSync } = require('node:sqlite');
	const old = new DatabaseSync(path.join(dataDir, 'plazma.db'));
	old.exec(`
		CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL, rev INTEGER NOT NULL);
		CREATE TABLE uploads (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, uploaded_at TEXT NOT NULL,
			size INTEGER NOT NULL, xlsx BLOB NOT NULL, snapshot TEXT);
		CREATE TABLE sample_edits (upload_id INTEGER NOT NULL REFERENCES uploads(id) ON DELETE CASCADE, mark TEXT NOT NULL,
			number TEXT, zakaz4ik TEXT, dateOtb TEXT, obem TEXT, skip INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (upload_id, mark));
		INSERT INTO settings VALUES ('elements', '[{"name":"Натрий"}]', 4), ('common', '{"markRow":"4"}', 2);
		INSERT INTO uploads (name, uploaded_at, size, xlsx) VALUES ('old.xlsx', '2026-11-20T10:00:00.000Z', 3, x'010203');
		INSERT INTO sample_edits (upload_id, mark, obem) VALUES (1, 'M1', '90');
		PRAGMA user_version = 1;
	`);
	old.close();

	for (let i = 0; i < 2; i++) {
		const store = openStore({ dataDir, defaultsDir });
		assert.equal(store.db.prepare('PRAGMA user_version').get().user_version, 5);
		assert.deepEqual(store.listUploads().map((u) => [u.name, u.sampleCount]), [['old.xlsx', null]]);
		assert.equal(store.getNumbers(1).size, 0);
		assert.deepEqual([store.getEdits(1).get('M1').obem, store.getEdits(1).get('M1').comment], ['90', null]);
		// rev 5: нитрат, нитрит и аммоний добавлены один раз при первом открытии
		assert.deepEqual([store.getSettings().elementsRev, store.getSettings().elements[0].name], [5, 'Натрий']);
		store.deleteSample(1, 7, 'M1');
		store.close();
	}
	const store = open(t, dataDir);
	assert.deepEqual([...store.getDeleted(1)], [[7, 'M1']]);
});

test('база неизвестной версии схемы — ошибка при открытии', (t) => {
	const dataDir = tempDir(t);
	open(t, dataDir).db.exec('PRAGMA user_version = 99');
	assert.throws(() => openStore({ dataDir, defaultsDir }), /неизвестная версия схемы 99/);
});

const writeLegacy = (dir, files) => {
	for (const [name, content] of Object.entries(files)) fs.writeFileSync(path.join(dir, name), content);
};

test('миграция 2.0.0: элементы, общие поля, Excel; повторный старт без дублей', (t) => {
	const dataDir = tempDir(t);
	const dia = JSON.parse(fs.readFileSync(path.join(defaultsDir, 'dia.json'), 'utf8')).slice(0, 5);
	writeLegacy(dataDir, {
		'dia.json': JSON.stringify(dia),
		'rep.json': JSON.stringify({ number: '239-26', date: '01.11.2026', pribor: 'ICP', markPage: 'Results', markCol: 'A', markRow: '4' }),
		'upload.xlsx': fixture,
		'upload.json': JSON.stringify({ name: 'Ноябрь.xlsx', uploadedAt: '2026-11-01T10:00:00.000Z' }),
	});
	let store = openStore({ dataDir, defaultsDir });
	const { elements, common } = store.getSettings();
	assert.deepEqual(elements.map((e) => e.name), [...dia.map((e) => e.name), ...NUTRIENTS]);
	assert.equal(common.pribor, 'ICP');
	assert.equal(common.number, undefined);
	assert.deepEqual(store.listUploads().map((u) => [u.name, u.uploadedAt]), [['Ноябрь.xlsx', '2026-11-01T10:00:00.000Z']]);
	store.close();

	store = openStore({ dataDir, defaultsDir });
	t.after(() => store.close());
	assert.equal(store.listUploads().length, 1);
	const { id } = store.listUploads()[0];
	store.assignNumbers(id, ['M1'], 2026);
	assert.equal(store.getNumbers(id).get('M1'), '240-26');
	assert.ok(fs.existsSync(path.join(dataDir, 'dia.json')));
	assert.ok(!fs.existsSync(path.join(dataDir, 'plazma.db.tmp')));
});

test('миграция: битый dia.json — ошибка, база не создаётся', (t) => {
	const dataDir = tempDir(t);
	writeLegacy(dataDir, { 'dia.json': '[{', 'rep.json': '{}' });
	assert.throws(() => openStore({ dataDir, defaultsDir }), /dia\.json/);
	assert.ok(!fs.existsSync(path.join(dataDir, 'plazma.db')));
});
