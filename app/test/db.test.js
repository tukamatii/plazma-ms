const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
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
	assert.equal(elements.length, 60);
	assert.equal(common.markRow, '4');
	assert.equal(elementsRev, 1);
	assert.equal(commonRev, 1);
	assert.equal(store.currentUploadId(), null);
	assert.ok(store.check());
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
	assert.equal(store.getSettings().elements.length, 60);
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
	store.saveEdits(a.id, [{ mark: 'M1', number: null, zakaz4ik: 'Иванов', dateOtb: null, obem: null, skip: false }]);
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
	store.saveEdits(id, [{ mark: 'M1', number: null, zakaz4ik: null, dateOtb: null, obem: '90', skip: true }]);
	assert.deepEqual(store.getEdits(id).get('M1'), { number: null, zakaz4ik: null, dateOtb: null, obem: '90', skip: true });
	store.saveEdits(id, [{ mark: 'M1', number: null, zakaz4ik: null, dateOtb: null, obem: null, skip: false }]);
	assert.equal(store.getEdits(id).size, 0);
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
	store.saveEdits(a.id, ['M1', 'M2'].map((mark) => ({ mark, number: null, zakaz4ik: mark, dateOtb: null, obem: null, skip: false })));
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

test('база 2.1.0 дополняется номерами, счёт продолжает номер из rep.json', (t) => {
	const dataDir = tempDir(t);
	const old = openStore({ dataDir, defaultsDir });
	const { id } = old.addUpload({ name: 'a.xlsx', xlsx: fixture });
	old.db.exec("DROP TABLE sample_numbers; DELETE FROM settings WHERE key = 'counter'; PRAGMA user_version = 1;");
	old.close();
	writeLegacy(dataDir, { 'rep.json': JSON.stringify({ number: ' 239-26 ' }) });

	const store = open(t, dataDir);
	assert.equal(store.db.prepare('PRAGMA user_version').get().user_version, 2);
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
	assert.deepEqual(elements.map((e) => e.name), dia.map((e) => e.name));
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
