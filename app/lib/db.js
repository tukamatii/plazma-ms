// Хранилище на встроенном SQLite: настройки (элементы и общие поля), загрузки Excel с историей,
// правки и номера отчётов проб. Файл один — data/plazma.db; бэкап снимает его копию через bin/snapshot.js.

const { DatabaseSync } = require('node:sqlite');
const fs = require('fs');
const path = require('path');

const SCHEMA_VERSION = 6;
const ELEMENT_FIELDS = ['name', 'page', 'col', 'row', 'factor', 'unit', 'min', 'max', 'ocean', 'digits', 'kind'];
const COMMON_FIELDS = ['date', 'dataAnalize', 'pribor', 'markPage', 'markCol', 'markRow', 'header', 'title'];
// у архива правятся только поля шапки отчёта; поиск проб снимка остаётся как был
const ARCHIVE_COMMON_FIELDS = ['date', 'dataAnalize', 'pribor'];
const EDIT_FIELDS = ['number', 'zakaz4ik', 'dateOtb', 'obem', 'comment', 'compareUpload', 'compareMark'];
const MAX_COMMENT = 2000;
const MAX_ELEMENTS = 500;
const MAX_TEXT = 500;
// Нитрат, нитрит и аммоний, которые 2.2.0-rc добавлял в пороги сам; владелец решил их убрать.
// Узнаём ровно свои строки — название и ячейка, — строку, заведённую специалистом, не трогаем
const ADDED_NUTRIENTS = [
	['NO<sub>3</sub><sup>-</sup> (нитраты)', 'Results!BN4'],
	['NO<sub>2</sub><sup>-</sup> (нитриты)', 'Results!BO4'],
	['NH<sub>4</sub><sup>+</sup> (аммоний)', 'Results!BP4'],
];
const NUTRIENTS_REMOVED = 'nutrients-removed';

class ConflictError extends Error {
	constructor(part) {
		super(`${part} changed by another tab`);
		this.part = part;
	}
}

const text = (v, max = MAX_TEXT) => (v == null ? '' : String(v).slice(0, max));
const pick = (obj, fields) => Object.fromEntries(fields.map((f) => [f, text(obj[f])]));
const cleanElements = (list) => list.slice(0, MAX_ELEMENTS).map((d) => pick(d, ELEMENT_FIELDS));
const cleanName = (name) => String(name ?? '').replace(/[\p{Cc}\p{Cf}]/gu, '').slice(0, 200) || 'upload.xlsx';
const toBuffer = (blob) => Buffer.from(blob.buffer, blob.byteOffset, blob.byteLength);

// Удаление действует на строку файла; маркировка нужна, чтобы не скрыть другую пробу,
// если лист или столбец маркировки поменяли
const DELETED_SAMPLES = `
	CREATE TABLE deleted_samples (
		upload_id INTEGER NOT NULL REFERENCES uploads(id) ON DELETE CASCADE,
		row INTEGER NOT NULL,
		mark TEXT NOT NULL,
		deleted_at TEXT NOT NULL,
		PRIMARY KEY (upload_id, row)
	);
`;

const NUMBERS_TABLE = `
	CREATE TABLE sample_numbers (
		upload_id INTEGER NOT NULL REFERENCES uploads(id) ON DELETE CASCADE,
		mark TEXT NOT NULL,
		number TEXT NOT NULL,
		PRIMARY KEY (upload_id, mark)
	);
`;

// Протокол КХА (схема 6): загрузки с разобранной первой вкладкой и протоколы — самодостаточные копии
// всего, что печатается. Номер и год — столбцами, чтобы искать повторы; остальное — JSON в data
const KHA_TABLES = `
	CREATE TABLE kha_uploads (
		id INTEGER PRIMARY KEY AUTOINCREMENT,
		name TEXT NOT NULL,
		uploaded_at TEXT NOT NULL,
		size INTEGER NOT NULL,
		xlsx BLOB NOT NULL,
		parsed TEXT NOT NULL,
		sample_count INTEGER NOT NULL
	);
	CREATE TABLE kha_protocols (
		id INTEGER PRIMARY KEY AUTOINCREMENT,
		number INTEGER NOT NULL,
		year INTEGER NOT NULL,
		data TEXT NOT NULL,
		created_at TEXT NOT NULL,
		updated_at TEXT NOT NULL,
		first_pdf_at TEXT,
		deleted_at TEXT,
		rev INTEGER NOT NULL DEFAULT 1
	);
`;

const SCHEMA = `
	CREATE TABLE settings (
		key TEXT PRIMARY KEY,
		value TEXT NOT NULL,
		rev INTEGER NOT NULL
	);
	CREATE TABLE uploads (
		id INTEGER PRIMARY KEY AUTOINCREMENT,
		name TEXT NOT NULL,
		uploaded_at TEXT NOT NULL,
		size INTEGER NOT NULL,
		xlsx BLOB NOT NULL,
		snapshot TEXT,
		sample_count INTEGER
	);
	CREATE TABLE sample_edits (
		upload_id INTEGER NOT NULL REFERENCES uploads(id) ON DELETE CASCADE,
		mark TEXT NOT NULL,
		number TEXT,
		zakaz4ik TEXT,
		dateOtb TEXT,
		obem TEXT,
		comment TEXT,
		compareUpload TEXT,
		compareMark TEXT,
		skip INTEGER NOT NULL DEFAULT 0,
		selected INTEGER NOT NULL DEFAULT 0,
		PRIMARY KEY (upload_id, mark)
	);
	${DELETED_SAMPLES}
	${NUMBERS_TABLE}
	${KHA_TABLES}
`;

// Схема 2 бывает двух видов: в 2.1.2 — номера отчётов, в 2.2.0-rc — число проб и удалённые
// пробы; 3 — всё это вместе; 4 — заключение и выбранный прошлый анализ у правки пробы; 5 — отметка
// для выгрузки; 6 — таблицы протокола КХА. Переход добавляет только то, чего в базе нет, и годится для любой из них
const upgradeSql = (db) => {
	const tables = new Set(db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((r) => r.name));
	const columns = (table) => new Set(db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name));
	const uploadColumns = columns('uploads'), editColumns = columns('sample_edits');
	return [
		uploadColumns.has('sample_count') ? '' : 'ALTER TABLE uploads ADD COLUMN sample_count INTEGER;',
		tables.has('deleted_samples') ? '' : DELETED_SAMPLES,
		tables.has('sample_numbers') ? '' : NUMBERS_TABLE,
		...['comment', 'compareUpload', 'compareMark'].map((c) => (editColumns.has(c) ? '' : `ALTER TABLE sample_edits ADD COLUMN ${c} TEXT;`)),
		// схема 5: проба в выгрузке только по явной отметке; прежний skip («снята») больше не читается,
		// поэтому после перехода все пробы не отмечены — так решил владелец
		editColumns.has('selected') ? '' : 'ALTER TABLE sample_edits ADD COLUMN selected INTEGER NOT NULL DEFAULT 0;',
		tables.has('kha_uploads') ? '' : KHA_TABLES,
	].join('');
};

const openDatabase = (file) => {
	const db = new DatabaseSync(file);
	// auto_vacuum действует, только если задан до создания таблиц
	db.exec('PRAGMA auto_vacuum = INCREMENTAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
	const version = db.prepare('PRAGMA user_version').get().user_version;
	if (version === 0) db.exec(`${SCHEMA} PRAGMA user_version = ${SCHEMA_VERSION};`);
	else if (version >= 1 && version < SCHEMA_VERSION) {
		db.exec('BEGIN IMMEDIATE');
		try {
			db.exec(`${upgradeSql(db)} PRAGMA user_version = ${SCHEMA_VERSION};`);
			db.exec('COMMIT');
		} catch (e) {
			db.exec('ROLLBACK');
			throw e;
		}
	} else if (version !== SCHEMA_VERSION) throw new Error(`plazma.db: неизвестная версия схемы ${version}`);
	return db;
};

// Нет файла — fallback; битый файл — ошибка, иначе пустые настройки тихо заменят настоящие
const readJson = (file, fallback) => {
	try {
		return JSON.parse(fs.readFileSync(file, 'utf8'));
	} catch (e) {
		if (e.code === 'ENOENT') return fallback;
		throw new Error(`${file}: ${e.message}`);
	}
};

// Перенос данных 2.0.0 (dia.json, rep.json, upload.xlsx) в новую базу. База собирается во
// временном файле и появляется под настоящим именем целиком; старые файлы остаются как есть
const migrateFromJson = (file, { dataDir, defaultsDir }) => {
	const tmp = file + '.tmp';
	fs.rmSync(tmp, { force: true });
	const source = (name) => {
		const fromData = readJson(path.join(dataDir, name), null);
		return fromData ?? readJson(path.join(defaultsDir, name), null);
	};
	const elements = source('dia.json');
	const rep = source('rep.json');
	if (!Array.isArray(elements) || rep === null || typeof rep !== 'object') throw new Error('dia.json или rep.json: неверный формат');

	const db = openDatabase(tmp);
	try {
		const insertSetting = db.prepare('INSERT INTO settings (key, value, rev) VALUES (?, ?, 1)');
		insertSetting.run('elements', JSON.stringify(cleanElements(elements)));
		insertSetting.run('common', JSON.stringify(pick(rep, COMMON_FIELDS)));
		const xlsxFile = path.join(dataDir, 'upload.xlsx');
		if (fs.existsSync(xlsxFile)) {
			const xlsx = fs.readFileSync(xlsxFile);
			const meta = readJson(path.join(dataDir, 'upload.json'), {});
			const uploadedAt = meta.uploadedAt || fs.statSync(xlsxFile).mtime.toISOString();
			db.prepare('INSERT INTO uploads (name, uploaded_at, size, xlsx) VALUES (?, ?, ?, ?)')
				.run(cleanName(meta.name), uploadedAt, xlsx.length, xlsx);
		}
	} finally {
		db.close();
	}
	fs.renameSync(tmp, file);
};

// Счётчик номеров отчётов — следующий номер по годам, { "2026": 240 }. Заводится один раз и
// продолжает последний номер 2.0.0 «239-26» из rep.json; битый rep.json счётчик не ломает
const OLD_NUMBER = /^\s*(\d+)-(\d{2})\s*$/;
const seedCounter = (dataDir) => {
	let rep = null;
	try {
		rep = readJson(path.join(dataDir, 'rep.json'), null);
	} catch (e) {}
	const m = OLD_NUMBER.exec(String(rep?.number ?? ''));
	return m ? { [2000 + Number(m[2])]: Number(m[1]) + 1 } : {};
};
const formatNumber = (n, year) => `${String(n).padStart(3, '0')}-${String(year).slice(-2)}`;

const openStore = ({ dataDir, defaultsDir }) => {
	const file = path.join(dataDir, 'plazma.db');
	if (!fs.existsSync(file)) migrateFromJson(file, { dataDir, defaultsDir });
	const db = openDatabase(file);
	if (!db.prepare("SELECT 1 FROM settings WHERE key = 'counter'").get()) {
		db.prepare("INSERT INTO settings (key, value, rev) VALUES ('counter', ?, 1)").run(JSON.stringify(seedCounter(dataDir)));
	}

	const transaction = (fn) => {
		db.exec('BEGIN IMMEDIATE');
		try {
			const result = fn();
			db.exec('COMMIT');
			return result;
		} catch (e) {
			db.exec('ROLLBACK');
			throw e;
		}
	};

	const readSetting = (key) => {
		const row = db.prepare('SELECT value, rev FROM settings WHERE key = ?').get(key);
		if (!row) throw new Error(`plazma.db: нет настройки ${key}`);
		return { value: JSON.parse(row.value), rev: row.rev };
	};
	const writeSetting = (key, value, rev) => {
		if (readSetting(key).rev !== rev) throw new ConflictError(key);
		db.prepare('UPDATE settings SET value = ?, rev = rev + 1 WHERE key = ?').run(JSON.stringify(value), key);
		return rev + 1;
	};

	const getSettings = () => {
		const common = readSetting('common'), elements = readSetting('elements');
		return { common: common.value, commonRev: common.rev, elements: elements.value, elementsRev: elements.rev };
	};

	// Пишутся только переданные части; если хоть одна устарела, не пишется ничего
	const saveSettings = ({ common, commonRev, elements, elementsRev }) => transaction(() => {
		const revs = { commonRev: readSetting('common').rev, elementsRev: readSetting('elements').rev };
		if (common) revs.commonRev = writeSetting('common', pick(common, COMMON_FIELDS), commonRev);
		if (elements) revs.elementsRev = writeSetting('elements', cleanElements(elements), elementsRev);
		return revs;
	});

	// Один раз: убрать из сохранённых порогов строки нитратов, добавленные автоматически. Снимки
	// прошлых загрузок не трогаем — с ними уходили их отчёты
	const removeNutrients = () => transaction(() => {
		if (db.prepare('SELECT 1 FROM settings WHERE key = ?').get(NUTRIENTS_REMOVED)) return;
		const { value: saved, rev } = readSetting('elements');
		const cell = (e) => `${e.page}!${String(e.col ?? '').trim().toUpperCase()}${String(e.row ?? '').trim()}`;
		const ours = (e) => ADDED_NUTRIENTS.some(([name, at]) => e.name === name && cell(e) === at);
		const elements = saved.filter((e) => !ours(e));
		if (elements.length !== saved.length) writeSetting('elements', cleanElements(elements), rev);
		db.prepare('INSERT OR IGNORE INTO settings (key, value, rev) VALUES (?, ?, 1)').run(NUTRIENTS_REMOVED, '1');
	});
	removeNutrients();

	const META_COLUMNS = 'id, name, uploaded_at, size, snapshot IS NOT NULL AS has_snapshot, sample_count';
	const uploadMeta = (row, currentId) => ({
		id: row.id,
		name: row.name,
		uploadedAt: row.uploaded_at,
		size: row.size,
		current: row.id === currentId,
		hasSnapshot: row.has_snapshot === 1,
		sampleCount: row.sample_count ?? null,
	});
	const currentUploadId = () => db.prepare('SELECT max(id) AS id FROM uploads').get().id ?? null;

	const listUploads = () => {
		const current = currentUploadId();
		return db.prepare(`SELECT ${META_COLUMNS} FROM uploads ORDER BY id DESC`).all().map((r) => uploadMeta(r, current));
	};

	const getUploadMeta = (id) => {
		const row = db.prepare(`SELECT ${META_COLUMNS} FROM uploads WHERE id = ?`).get(id);
		return row ? uploadMeta(row, currentUploadId()) : null;
	};

	const getUploadXlsx = (id) => {
		const row = db.prepare('SELECT xlsx FROM uploads WHERE id = ?').get(id);
		return row ? toBuffer(row.xlsx) : null;
	};

	const getCounter = () => readSetting('counter').value;
	const writeCounter = (counter) => db.prepare("UPDATE settings SET value = ?, rev = rev + 1 WHERE key = 'counter'").run(JSON.stringify(counter));
	// Ручная поправка счёта, если номера ушли зря: следующая проба года year получит номер next
	const setCounter = (year, next) => transaction(() => writeCounter({ ...getCounter(), [year]: next }));

	// Маркировкам загрузки без номера — следующие номера года по порядку проб. Номер выдаётся один
	// раз: повторный вызов и перезагрузка того же файла номера не меняют
	const numberMarks = (uploadId, marks, year) => {
		const numbered = new Set(db.prepare('SELECT mark FROM sample_numbers WHERE upload_id = ?').all(uploadId).map((r) => r.mark));
		const fresh = [...new Set(marks)].filter((mark) => !numbered.has(mark));
		if (!fresh.length) return;
		const counter = getCounter();
		let next = counter[year] ?? 1;
		const insert = db.prepare('INSERT INTO sample_numbers (upload_id, mark, number) VALUES (?, ?, ?)');
		for (const mark of fresh) insert.run(uploadId, mark, formatNumber(next++, year));
		writeCounter({ ...counter, [year]: next });
	};
	const assignNumbers = (uploadId, marks, year) => transaction(() => numberMarks(uploadId, marks, year));

	// Номера заново: marks (неудалённых проб, по порядку) — подряд с first, ручные номера загрузки
	// снимаются, иначе перекрыли бы выданные. Номера удалённых проб остаются: иначе при открытии
	// загрузки им выдались бы новые и сдвинули счёт
	const renumberUpload = (uploadId, marks, year, first) => transaction(() => {
		const unique = [...new Set(marks)];
		const remove = db.prepare('DELETE FROM sample_numbers WHERE upload_id = ? AND mark = ?');
		const insert = db.prepare('INSERT INTO sample_numbers (upload_id, mark, number) VALUES (?, ?, ?)');
		unique.forEach((mark, i) => {
			remove.run(uploadId, mark);
			insert.run(uploadId, mark, formatNumber(first + i, year));
		});
		db.prepare('UPDATE sample_edits SET number = NULL WHERE upload_id = ?').run(uploadId);
		const next = first + unique.length;
		writeCounter({ ...getCounter(), [year]: next });
		return { first, last: next - 1, next };
	});

	// Выданные номера года year в диапазоне from…to, кроме загрузки exclude: перед загрузкой с другим
	// первым номером и перед перенумерацией, чтобы клиенты не получили повторы. Номер — с последней загрузкой
	const takenNumbers = (year, from, to, exclude = null) => {
		const rows = db.prepare(`SELECT n.number, max(u.id) AS uploadId FROM sample_numbers n JOIN uploads u ON u.id = n.upload_id
			WHERE n.number LIKE ? AND u.id IS NOT ?
				AND CAST(substr(n.number, 1, instr(n.number, '-') - 1) AS INTEGER) BETWEEN ? AND ?
			GROUP BY n.number ORDER BY CAST(substr(n.number, 1, instr(n.number, '-') - 1) AS INTEGER)`)
			.all('%-' + String(year).slice(-2), exclude, from, to);
		const meta = db.prepare('SELECT name, uploaded_at FROM uploads WHERE id = ?');
		return {
			count: rows.length,
			taken: rows.slice(0, 3).map((r) => {
				const u = meta.get(r.uploadId);
				return { number: r.number, uploadId: r.uploadId, name: u.name, uploadedAt: u.uploaded_at };
			}),
		};
	};

	const getNumbers = (uploadId) => new Map(db.prepare('SELECT mark, number FROM sample_numbers WHERE upload_id = ?').all(uploadId)
		.map((r) => [r.mark, r.number]));

	// marks — маркировки проб нового файла: их правки и номера переезжают из предыдущей загрузки,
	// новым маркировкам выдаются номера года year. Удалённые пробы не переходят: удаление действует
	// только в своей загрузке. Предыдущая загрузка замораживает живые настройки: с ними уходили её отчёты
	// first — номер, с которого специалист начал файл: счёт года ставится на него до выдачи номеров
	const addUpload = ({ name, xlsx, marks = [], year = new Date().getFullYear(), first = null }) => transaction(() => {
		const previous = currentUploadId();
		const uploadedAt = new Date().toISOString();
		const { lastInsertRowid } = db.prepare('INSERT INTO uploads (name, uploaded_at, size, xlsx, sample_count) VALUES (?, ?, ?, ?, ?)')
			.run(cleanName(name), uploadedAt, xlsx.length, xlsx, marks.length);
		const id = Number(lastInsertRowid);
		if (previous) {
			const { elements, common } = getSettings();
			db.prepare('UPDATE uploads SET snapshot = ? WHERE id = ?').run(JSON.stringify({ elements, common }), previous);
			// отметка для выгрузки — только в своей загрузке, в следующую не переходит
			db.prepare(`INSERT INTO sample_edits (upload_id, mark, ${EDIT_FIELDS.join(', ')})
				SELECT ?, mark, ${EDIT_FIELDS.join(', ')} FROM sample_edits
				WHERE upload_id = ? AND mark IN (SELECT value FROM json_each(?))
					AND (${EDIT_FIELDS.map((f) => `${f} IS NOT NULL`).join(' OR ')})`).run(id, previous, JSON.stringify(marks));
			db.prepare(`INSERT INTO sample_numbers (upload_id, mark, number)
				SELECT ?, mark, number FROM sample_numbers
				WHERE upload_id = ? AND mark IN (SELECT value FROM json_each(?))`).run(id, previous, JSON.stringify(marks));
		}
		if (first !== null) writeCounter({ ...getCounter(), [year]: first });
		numberMarks(id, marks, year);
		return uploadMeta({ id, name: cleanName(name), uploaded_at: uploadedAt, size: xlsx.length, has_snapshot: 0, sample_count: marks.length }, id);
	});

	const setSampleCount = (id, count) => db.prepare('UPDATE uploads SET sample_count = ? WHERE id = ?').run(count, id);

	// mode: 'snapshot' — снимок архивной загрузки, 'current' — живые настройки.
	// У текущей загрузки снимка нет, для неё всегда живые ('live')
	const settingsFor = (uploadId, mode = 'snapshot') => {
		const live = getSettings();
		const row = db.prepare('SELECT snapshot FROM uploads WHERE id = ?').get(uploadId);
		if (!row || row.snapshot === null) return { elements: live.elements, common: live.common, mode: 'live' };
		if (mode === 'current') return { elements: live.elements, common: live.common, mode: 'current' };
		const snapshot = JSON.parse(row.snapshot);
		return { elements: snapshot.elements, common: snapshot.common, commonRev: snapshot.commonRev ?? 0, mode: 'snapshot' };
	};

	// Правка общих полей отчёта в снимке архива: пороги и поиск проб снимка не трогаются.
	// null — загрузки нет; у текущей снимка нет, её поля живые
	const saveSnapshotCommon = (uploadId, common, rev) => transaction(() => {
		const row = db.prepare('SELECT snapshot FROM uploads WHERE id = ?').get(uploadId);
		if (!row) return null;
		if (row.snapshot === null) throw new ConflictError('current');
		const snapshot = JSON.parse(row.snapshot);
		if ((snapshot.commonRev ?? 0) !== rev) throw new ConflictError('archiveCommon');
		const next = { ...snapshot, common: { ...snapshot.common, ...pick(common, ARCHIVE_COMMON_FIELDS) }, commonRev: rev + 1 };
		db.prepare('UPDATE uploads SET snapshot = ? WHERE id = ?').run(JSON.stringify(next), uploadId);
		return rev + 1;
	});

	const deleteUpload = (id) => {
		const deleted = transaction(() => {
			if (id === currentUploadId()) throw new ConflictError('current');
			return db.prepare('DELETE FROM uploads WHERE id = ?').run(id).changes > 0;
		});
		if (deleted) db.exec('PRAGMA incremental_vacuum');
		return deleted;
	};

	const getEdits = (uploadId) => {
		const edits = new Map();
		for (const row of db.prepare('SELECT * FROM sample_edits WHERE upload_id = ?').all(uploadId)) {
			edits.set(row.mark, { ...Object.fromEntries(EDIT_FIELDS.map((f) => [f, row[f]])), selected: row.selected === 1 });
		}
		return edits;
	};

	// edit: { mark, number, zakaz4ik, dateOtb, obem, comment, compareUpload, compareMark, selected };
	// null в поле — значение по умолчанию. Правка без отличий от умолчаний удаляется, чтобы не копилась
	const saveEdits = (uploadId, edits) => transaction(() => {
		const upsert = db.prepare(`INSERT INTO sample_edits (upload_id, mark, ${EDIT_FIELDS.join(', ')}, selected)
			VALUES (?, ?, ${EDIT_FIELDS.map(() => '?').join(', ')}, ?)
			ON CONFLICT (upload_id, mark) DO UPDATE SET ${EDIT_FIELDS.map((f) => `${f} = excluded.${f}`).join(', ')}, selected = excluded.selected`);
		const remove = db.prepare('DELETE FROM sample_edits WHERE upload_id = ? AND mark = ?');
		for (const edit of edits) {
			const values = EDIT_FIELDS.map((f) => (edit[f] == null ? null : text(edit[f], f === 'comment' ? MAX_COMMENT : MAX_TEXT)));
			if (values.every((v) => v === null) && !edit.selected) remove.run(uploadId, edit.mark);
			else upsert.run(uploadId, edit.mark, ...values, edit.selected ? 1 : 0);
		}
	});

	// row → маркировка удалённой пробы
	const getDeleted = (uploadId) => new Map(db.prepare('SELECT row, mark FROM deleted_samples WHERE upload_id = ?')
		.all(uploadId).map((r) => [r.row, r.mark]));

	const deleteSample = (uploadId, row, mark) => db.prepare(`INSERT INTO deleted_samples (upload_id, row, mark, deleted_at)
		VALUES (?, ?, ?, ?)
		ON CONFLICT (upload_id, row) DO UPDATE SET mark = excluded.mark, deleted_at = excluded.deleted_at`)
		.run(uploadId, row, text(mark), new Date().toISOString());

	const restoreSample = (uploadId, row) => db.prepare('DELETE FROM deleted_samples WHERE upload_id = ? AND row = ?').run(uploadId, row);

	// Номер возвращённой пробы мог уйти другой при перенумерации: тогда он снимается,
	// и при открытии текущей загрузки проба получит следующий номер счёта
	const releaseTakenNumber = (uploadId, mark) => db.prepare(`DELETE FROM sample_numbers WHERE upload_id = ? AND mark = ?
		AND number IN (SELECT number FROM sample_numbers WHERE upload_id = ? AND mark <> ?)`).run(uploadId, mark, uploadId, mark);

	// Последняя загрузка не удаляется никогда: без неё нечего показывать
	const prune = ({ keepDays, keepMb, now = Date.now() }) => {
		const removed = transaction(() => {
			const current = currentUploadId();
			if (current === null) return 0;
			const cutoff = new Date(now - keepDays * 24 * 3600 * 1000).toISOString();
			let count = db.prepare('DELETE FROM uploads WHERE id <> ? AND uploaded_at < ?').run(current, cutoff).changes;
			let total = 0;
			const remove = db.prepare('DELETE FROM uploads WHERE id = ?');
			for (const row of db.prepare('SELECT id, size FROM uploads ORDER BY id DESC').all()) {
				total += row.size;
				if (row.id !== current && total > keepMb * 1024 * 1024) count += remove.run(row.id).changes;
			}
			return count;
		});
		if (removed) db.exec('PRAGMA incremental_vacuum');
		return removed;
	};

	return {
		db,
		getSettings,
		saveSettings,
		listUploads,
		getUploadMeta,
		getUploadXlsx,
		addUpload,
		setSampleCount,
		assignNumbers,
		renumberUpload,
		takenNumbers,
		getNumbers,
		getCounter,
		setCounter,
		settingsFor,
		saveSnapshotCommon,
		deleteUpload,
		currentUploadId,
		getEdits,
		saveEdits,
		getDeleted,
		deleteSample,
		restoreSample,
		releaseTakenNumber,
		prune,
		check: () => db.prepare('SELECT 1 AS ok').get().ok === 1,
		close: () => db.close(),
	};
};

module.exports = { openStore, ConflictError, COMMON_FIELDS, ELEMENT_FIELDS, EDIT_FIELDS };
