// Хранилище протокола КХА в общей базе plazma.db: справочник элементов, счёт номеров по годам,
// загрузки Excel и протоколы. Таблицы создаёт lib/db.js (схема 6), здесь — работа с ними.

const fs = require('fs');
const path = require('path');
const { ConflictError } = require('../db');

const HOUR = 3600 * 1000;
// Протокол сам закрывается для правок через сутки после первого PDF
const ISSUE_AFTER_MS = 24 * HOUR;
const { ELEMENT_LIMITS } = require('../../public/kha-shared');

const ELEMENT_FIELDS = Object.keys(ELEMENT_LIMITS);

class LockedError extends Error {}

const text = (v, max) => (v == null ? '' : String(v).slice(0, max));
const cleanElements = (list) => list.map((e) => Object.fromEntries(ELEMENT_FIELDS.map((f) => [f, text(e[f], ELEMENT_LIMITS[f]).trim()])));
const cleanName = (name) => String(name ?? '').replace(/[\p{Cc}\p{Cf}]/gu, '').slice(0, 200) || 'upload.xlsx';

const openKhaStore = ({ db, defaultsDir }) => {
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
	const writeSetting = (key, value) => db.prepare('UPDATE settings SET value = ?, rev = rev + 1 WHERE key = ?').run(JSON.stringify(value), key);

	// Справочник при первом запуске — 59 элементов присланного протокола; счёт пуст: первый номер года спрашивается
	const seed = JSON.parse(fs.readFileSync(path.join(defaultsDir, 'kha-elements.json'), 'utf8'));
	const insert = db.prepare('INSERT OR IGNORE INTO settings (key, value, rev) VALUES (?, ?, 1)');
	insert.run('kha_elements', JSON.stringify(cleanElements(seed)));
	insert.run('kha_counter', '{}');

	const getSettings = () => {
		const elements = readSetting('kha_elements');
		return { elements: elements.value, elementsRev: elements.rev, counter: readSetting('kha_counter').value };
	};
	const saveElements = (elements, rev) => transaction(() => {
		if (readSetting('kha_elements').rev !== rev) throw new ConflictError('elements');
		writeSetting('kha_elements', cleanElements(elements));
		return rev + 1;
	});

	// Следующий номер года: за счётом и за самым большим номером года, удалённые тоже считаются — их номера
	// не выдаются второй раз. Счёт двигает только создание протокола: опечатка в номере его не сдвигает.
	// null — в этом году ещё ничего не было, номер спрашивается
	const nextNumber = (year) => {
		const counter = readSetting('kha_counter').value[year] ?? null;
		const max = db.prepare('SELECT max(number) AS n FROM kha_protocols WHERE year = ?').get(year).n;
		if (counter === null && max === null) return null;
		return Math.max(counter ?? 0, (max ?? 0) + 1);
	};
	const bumpCounter = (year, number) => {
		const counter = readSetting('kha_counter').value;
		if ((counter[year] ?? 0) <= number) writeSetting('kha_counter', { ...counter, [year]: number + 1 });
	};

	// size — xlsx и разобранная таблица вместе: автоочистка считает место, которое загрузка занимает в базе
	const META = 'id, name, uploaded_at, size, sample_count';
	const currentUploadId = () => db.prepare('SELECT max(id) AS id FROM kha_uploads').get().id ?? null;
	const uploadMeta = (row, current) => ({
		id: row.id, name: row.name, uploadedAt: row.uploaded_at, size: row.size, current: row.id === current, sampleCount: row.sample_count,
	});
	const listUploads = () => {
		const current = currentUploadId();
		return db.prepare(`SELECT ${META} FROM kha_uploads ORDER BY id DESC`).all().map((r) => uploadMeta(r, current));
	};
	const getUpload = (id) => {
		const row = db.prepare(`SELECT ${META}, parsed FROM kha_uploads WHERE id = ?`).get(id);
		return row ? { meta: uploadMeta(row, currentUploadId()), parsed: JSON.parse(row.parsed) } : null;
	};
	const addUpload = ({ name, xlsx, parsed }) => {
		const uploadedAt = new Date().toISOString();
		const json = typeof parsed === 'string' ? parsed : JSON.stringify(parsed);
		const { lastInsertRowid } = db.prepare('INSERT INTO kha_uploads (name, uploaded_at, size, xlsx, parsed, sample_count) VALUES (?, ?, ?, ?, ?, ?)')
			.run(cleanName(name), uploadedAt, xlsx.length + Buffer.byteLength(json), xlsx, json, JSON.parse(json).rows.length);
		return uploadMeta(db.prepare(`SELECT ${META} FROM kha_uploads WHERE id = ?`).get(Number(lastInsertRowid)), Number(lastInsertRowid));
	};
	// Последнюю загрузку не удаляем: без неё нечего показывать
	const deleteUpload = (id) => {
		const deleted = transaction(() => {
			if (id === currentUploadId()) throw new ConflictError('current');
			return db.prepare('DELETE FROM kha_uploads WHERE id = ?').run(id).changes > 0;
		});
		if (deleted) db.exec('PRAGMA incremental_vacuum');
		return deleted;
	};
	// Как у моря: старше keepDays и всё, что сверх keepMb от новых к старым, кроме последней.
	// Протоколы от загрузок не зависят — у них свои копии значений
	const prune = ({ keepDays, keepMb, now = Date.now() }) => {
		const removed = transaction(() => {
			const current = currentUploadId();
			if (current === null) return 0;
			const cutoff = new Date(now - keepDays * 24 * HOUR).toISOString();
			let count = db.prepare('DELETE FROM kha_uploads WHERE id <> ? AND uploaded_at < ?').run(current, cutoff).changes;
			let total = 0;
			const remove = db.prepare('DELETE FROM kha_uploads WHERE id = ?');
			for (const row of db.prepare('SELECT id, size FROM kha_uploads ORDER BY id DESC').all()) {
				total += row.size;
				if (row.id !== current && total > keepMb * 1024 * 1024) count += remove.run(row.id).changes;
			}
			return count;
		});
		if (removed) db.exec('PRAGMA incremental_vacuum');
		return removed;
	};

	// Выдан: прошли сутки с первого PDF. Считается при каждом чтении, без таймеров
	const protocolOf = (row, now = Date.now()) => {
		const firstPdf = row.first_pdf_at ? Date.parse(row.first_pdf_at) : null;
		const issuesAt = firstPdf === null ? null : new Date(firstPdf + ISSUE_AFTER_MS).toISOString();
		return {
			id: row.id, number: row.number, year: row.year, ...JSON.parse(row.data),
			createdAt: row.created_at, updatedAt: row.updated_at, firstPdfAt: row.first_pdf_at, issuesAt,
			issued: firstPdf !== null && now >= firstPdf + ISSUE_AFTER_MS, deleted: !!row.deleted_at, rev: row.rev,
		};
	};
	const getProtocol = (id, now) => {
		const row = db.prepare('SELECT * FROM kha_protocols WHERE id = ?').get(id);
		return row ? protocolOf(row, now) : null;
	};
	// Для списка: без значений проб, но с маркировками — по ним видно, в каком протоколе проба.
	// Нужные поля достаёт SQLite: список не разбирает в куче протоколы целиком
	const listProtocols = (now = Date.now()) => db.prepare(`SELECT id, number, year, first_pdf_at, updated_at,
			json_extract(data, '$.date') AS date, json_extract(data, '$.fields.customer') AS customer,
			json_array_length(data, '$.samples') AS sample_count,
			(SELECT count(*) FROM json_each(data, '$.elements') WHERE json_extract(value, '$.included') = 1) AS element_count,
			(SELECT json_group_array(json_extract(value, '$.mark')) FROM json_each(data, '$.samples')) AS marks
		FROM kha_protocols WHERE deleted_at IS NULL ORDER BY id DESC`).all().map((row) => {
		const firstPdf = row.first_pdf_at ? Date.parse(row.first_pdf_at) : null;
		return {
			id: row.id, number: row.number, year: row.year, date: row.date ?? '', customer: row.customer ?? '', sampleCount: row.sample_count,
			elementCount: row.element_count, marks: JSON.parse(row.marks), updatedAt: row.updated_at,
			issuesAt: firstPdf === null ? null : new Date(firstPdf + ISSUE_AFTER_MS).toISOString(),
			issued: firstPdf !== null && now >= firstPdf + ISSUE_AFTER_MS,
		};
	});
	// Последний неудалённый протокол: из него новый берёт поля и галки элементов
	const lastProtocol = () => {
		const row = db.prepare('SELECT * FROM kha_protocols WHERE deleted_at IS NULL ORDER BY id DESC LIMIT 1').get();
		return row ? protocolOf(row) : null;
	};

	const createProtocol = ({ number, year, data }) => transaction(() => {
		const at = new Date().toISOString();
		const { lastInsertRowid } = db.prepare('INSERT INTO kha_protocols (number, year, data, created_at, updated_at) VALUES (?, ?, ?, ?, ?)')
			.run(number, year, JSON.stringify(data), at, at);
		bumpCounter(year, number);
		return getProtocol(Number(lastInsertRowid));
	});

	// change(protocol) → { number, year, data }: правка поверх того, что лежит в базе. null — протокола нет
	const updateProtocol = (id, rev, change, now = Date.now()) => transaction(() => {
		const current = getProtocol(id, now);
		if (!current || current.deleted) return null;
		if (rev !== null && current.rev !== rev) throw new ConflictError('protocol');
		if (current.issued) throw new LockedError('issued');
		const { number, year, data } = change(current);
		db.prepare('UPDATE kha_protocols SET number = ?, year = ?, data = ?, updated_at = ?, rev = rev + 1 WHERE id = ?')
			.run(number, year, JSON.stringify(data), new Date(now).toISOString(), id);
		return getProtocol(id, now);
	});

	// Первый PDF запускает отсчёт суток до выдачи; следующие его не сдвигают. false — протокола нет
	const markPdf = (id, now = Date.now()) => {
		db.prepare('UPDATE kha_protocols SET first_pdf_at = ? WHERE id = ? AND first_pdf_at IS NULL AND deleted_at IS NULL').run(new Date(now).toISOString(), id);
		return !!db.prepare('SELECT 1 FROM kha_protocols WHERE id = ? AND deleted_at IS NULL').get(id);
	};
	// «Открыть для правки»: снова черновик, отсчёт начнёт следующий PDF
	// «Закрыть для правок»: специалист закрывает протокол сам, не дожидаясь суток. Выдача считается от первого PDF,
	// поэтому отметка ставится на сутки назад; уже выданный не трогаем. false — протокола нет
	const issueNow = (id, now = Date.now()) => db.prepare(`UPDATE kha_protocols SET first_pdf_at = ?, rev = rev + 1
		WHERE id = ? AND deleted_at IS NULL AND (first_pdf_at IS NULL OR first_pdf_at > ?)`)
		.run(new Date(now - ISSUE_AFTER_MS).toISOString(), id, new Date(now - ISSUE_AFTER_MS).toISOString()).changes > 0
		|| !!db.prepare('SELECT 1 FROM kha_protocols WHERE id = ? AND deleted_at IS NULL').get(id);
	const reopen = (id) => db.prepare('UPDATE kha_protocols SET first_pdf_at = NULL, rev = rev + 1 WHERE id = ? AND deleted_at IS NULL').run(id).changes > 0;

	// Удаляется только черновик; номер удалённого в счёт не возвращается
	const deleteProtocol = (id, now = Date.now()) => transaction(() => {
		const current = getProtocol(id, now);
		if (!current || current.deleted) return false;
		if (current.issued) throw new LockedError('issued');
		db.prepare('UPDATE kha_protocols SET deleted_at = ? WHERE id = ?').run(new Date(now).toISOString(), id);
		return true;
	});
	const restoreProtocol = (id) => db.prepare('UPDATE kha_protocols SET deleted_at = NULL WHERE id = ? AND deleted_at IS NOT NULL').run(id).changes > 0;

	// Корзина: удалённые протоколы, от недавно удалённых к давним
	const listTrash = () => db.prepare(`SELECT id, number, year, deleted_at, json_extract(data, '$.date') AS date,
			json_extract(data, '$.fields.customer') AS customer, json_array_length(data, '$.samples') AS sample_count
		FROM kha_protocols WHERE deleted_at IS NOT NULL ORDER BY deleted_at DESC, id DESC`).all()
		.map((r) => ({ id: r.id, number: r.number, year: r.year, date: r.date ?? '', customer: r.customer ?? '', sampleCount: r.sample_count, deletedAt: r.deleted_at }));
	const trashCount = () => db.prepare('SELECT count(*) AS n FROM kha_protocols WHERE deleted_at IS NOT NULL').get().n;
	// «Удалить навсегда» — только из корзины. Номер всё равно не выдаётся второй раз: счёт года встаёт за ним
	const purgeProtocol = (id) => transaction(() => {
		const row = db.prepare('SELECT number, year FROM kha_protocols WHERE id = ? AND deleted_at IS NOT NULL').get(id);
		if (!row) return false;
		bumpCounter(row.year, row.number);
		db.prepare('DELETE FROM kha_protocols WHERE id = ?').run(id);
		return true;
	});
	// Протоколы чистятся как загрузки: старше keepDays и всё, что сверх keepMb от новых к старым, выданные и корзина тоже.
	// Последний живой остаётся: из него новый протокол берёт поля. Номер стёртого второй раз не выдаётся
	const pruneProtocols = ({ keepDays, keepMb, now = Date.now() }) => {
		const removed = transaction(() => {
			const last = db.prepare('SELECT max(id) AS id FROM kha_protocols WHERE deleted_at IS NULL').get().id;
			const cutoff = new Date(now - keepDays * 24 * HOUR).toISOString();
			const old = [];
			let total = 0;
			for (const row of db.prepare('SELECT id, number, year, created_at, length(CAST(data AS BLOB)) AS size FROM kha_protocols ORDER BY id DESC').all()) {
				total += row.size;
				if (row.id !== last && (row.created_at < cutoff || total > keepMb * 1024 * 1024)) old.push(row);
			}
			const remove = db.prepare('DELETE FROM kha_protocols WHERE id = ?');
			for (const row of old) {
				bumpCounter(row.year, row.number);
				remove.run(row.id);
			}
			return old.length;
		});
		if (removed) db.exec('PRAGMA incremental_vacuum');
		return removed;
	};

	return {
		getSettings, saveElements, nextNumber, listUploads, getUpload, addUpload, deleteUpload, currentUploadId, prune,
		getProtocol, listProtocols, lastProtocol, createProtocol, updateProtocol, markPdf, issueNow, reopen, deleteProtocol, restoreProtocol,
		listTrash, trashCount, purgeProtocol, pruneProtocols,

	};
};

module.exports = { openKhaStore, LockedError, ISSUE_AFTER_MS };
