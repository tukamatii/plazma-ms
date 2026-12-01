// Протокол КХА: новый протокол из прошлого, приём правок со страницы, пробы из загрузок.
// Протокол хранит копию всего, что печатает: значения проб, строки элементов, поля и тексты лаборатории.

const fs = require('fs');
const path = require('path');
const { keyOf, own, datesToCheck, MAX_SAMPLES, MAX_ELEMENTS, ELEMENT_LIMITS } = require('../../public/kha-shared');

const FIELD_KEYS = ['sampleName', 'customer', 'count', 'document', 'received', 'preparation', 'analysed', 'equipment', 'method'];
// Переходят из прошлого протокола; предъявитель и количество проб каждый раз вводятся заново
const CARRIED_FIELDS = ['sampleName', 'document', 'received', 'preparation', 'analysed', 'equipment', 'method'];
const TEXT_KEYS = ['org', 'address', 'lab', 'notice', 'title', 'pdkTitle', 'footnotes', 'executor'];
const ELEMENT_KEYS = Object.keys(ELEMENT_LIMITS);
const MAX_FIELD = 500;
const MAX_LONG = 2000;
const MAX_MANUAL = 30;
const LONG = new Set(['method', 'lab', 'footnotes']);

class InputError extends Error {}

const text = (v, max) => String(v ?? '').slice(0, max);
const yearOf = (date) => Number(/(\d{4})\s*$/.exec(String(date ?? ''))?.[1]) || null;
// Сегодня по Москве: «28.11.2026»
const todayRu = (now = new Date()) => now.toLocaleDateString('ru-RU', { timeZone: 'Europe/Moscow', day: '2-digit', month: '2-digit', year: 'numeric' });

// Тексты первого протокола: заглушки из defaults/, настоящие реквизиты лаборатории — из data/kha-texts.json
// на сервере. Их нет в git: репозиторий публичный, а в реквизитах ФИО и адрес. Дальше тексты переходят
// из прошлого протокола
const TEXTS_FILE = 'kha-texts.json';
let firstDefaults;
const defaults = () => {
	if (firstDefaults) return firstDefaults;
	const base = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'defaults', 'kha-protocol.json'), 'utf8'));
	const dataDir = process.env.DATA_DIR || path.join(__dirname, '..', '..', 'data');
	let local = {};
	try {
		local = JSON.parse(fs.readFileSync(path.join(dataDir, TEXTS_FILE), 'utf8'));
	} catch (e) {
		if (e.code !== 'ENOENT') throw new Error(`${TEXTS_FILE}: ${e.message}`);
	}
	const own = isObject(local.texts) ? Object.fromEntries(TEXT_KEYS.filter((k) => typeof local.texts[k] === 'string').map((k) => [k, local.texts[k]])) : {};
	firstDefaults = { ...base, texts: { ...base.texts, ...own } };
	return firstDefaults;
};

// Проба протокола из строки загрузки: значения всех столбцов файла, правки специалиста отдельно
const sampleFrom = (upload, row, id) => ({
	id, uploadId: upload.meta.id, uploadName: upload.meta.name, row: row.row, mark: row.mark, label: row.mark, values: row.values, manual: {},
});
const rowsOf = (upload, rows) => rows.map((n) => upload.parsed.rows.find((r) => r.row === n)).filter(Boolean);

// Элемент отмечен, если отмечен в прошлом протоколе (новый в справочнике — отмечен) и столбец есть в файлах проб
const pickElements = (catalog, samples, previous) => catalog.map((e) => {
	const before = previous && previous.elements.find((p) => p.symbol === e.symbol);
	const present = samples.some((s) => Object.prototype.hasOwnProperty.call(s.values, keyOf(e)));
	return { ...Object.fromEntries(ELEMENT_KEYS.map((k) => [k, text(e[k], ELEMENT_LIMITS[k])])), included: (before ? before.included : true) && present };
});

const newProtocol = ({ previous, catalog, upload, rows, number, now = new Date() }) => {
	const found = rowsOf(upload, rows).slice(0, MAX_SAMPLES);
	if (!found.length) throw new InputError('Отметьте хотя бы одну пробу');
	const samples = found.map((row, i) => sampleFrom(upload, row, i + 1));
	const first = defaults();
	const fields = Object.fromEntries(FIELD_KEYS.map((k) => [k, CARRIED_FIELDS.includes(k) ? (previous ? previous.fields[k] : first.fields[k]) ?? '' : '']));
	const date = todayRu(now);
	return {
		number,
		year: yearOf(date),
		data: {
			date,
			fields,
			// даты поступления и анализа перешли из прошлого протокола — подсвечены, пока специалист их не подтвердит
			datesToCheck: previous ? ['received', 'analysed'].filter((k) => fields[k]) : [],
			texts: { ...first.texts, ...(previous ? previous.texts : {}) },
			samples,
			elements: pickElements(catalog, samples, previous),
			nextSampleId: samples.length + 1,
		},
	};
};

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const validNumber = (n) => Number.isInteger(n) && n >= 1 && n <= 99999;

// Правка со страницы поверх сохранённого протокола. Значения из файла страница не присылает и не меняет:
// у пробы правятся только подпись и ручные значения, порядок и состав — по id
const applyEdit = (current, input) => {
	if (!isObject(input)) throw new InputError('Неверный формат протокола');
	if (!validNumber(input.number)) throw new InputError('Номер протокола — целое число от 1 до 99999');
	const date = text(input.date, 20).trim();
	const fields = isObject(input.fields) ? input.fields : {};
	const texts = isObject(input.texts) ? input.texts : {};
	if (!Array.isArray(input.elements) || input.elements.length > MAX_ELEMENTS || !input.elements.every(isObject)) throw new InputError('Неверный список элементов');
	if (!Array.isArray(input.samples) || !input.samples.every(isObject)) throw new InputError('Неверный список проб');

	const byId = new Map(current.samples.map((s) => [s.id, s]));
	const seen = new Set();
	const samples = [];
	for (const edit of input.samples) {
		const sample = byId.get(edit.id);
		if (!sample || seen.has(edit.id)) continue;
		seen.add(edit.id);
		const manual = {};
		if (isObject(edit.manual)) {
			for (const [key, value] of Object.entries(edit.manual)) {
				const v = text(value, MAX_MANUAL).trim();
				if (v && key !== '__proto__' && Object.keys(manual).length < MAX_ELEMENTS) manual[text(key, 100)] = v;
			}
		}
		samples.push({ ...sample, label: text(edit.label, MAX_FIELD).trim() || sample.mark, manual });
	}

	return {
		number: input.number,
		year: yearOf(date) ?? current.year,
		data: {
			date,
			fields: Object.fromEntries(FIELD_KEYS.map((k) => [k, text(fields[k], LONG.has(k) ? MAX_LONG : MAX_FIELD)])),
			datesToCheck: datesToCheck(input),
			texts: Object.fromEntries(TEXT_KEYS.map((k) => [k, text(texts[k], LONG.has(k) ? MAX_LONG : MAX_FIELD)])),
			samples,
			elements: input.elements.map((e) => ({ ...Object.fromEntries(ELEMENT_KEYS.map((k) => [k, text(e[k], ELEMENT_LIMITS[k]).trim()])), included: e.included === true })),
			nextSampleId: current.nextSampleId,
		},
	};
};

const dataOf = (p) => ({
	date: p.date, fields: p.fields, datesToCheck: p.datesToCheck, texts: p.texts, samples: p.samples, elements: p.elements, nextSampleId: p.nextSampleId,
});

// Пробы из любой загрузки в конец протокола; та же строка той же загрузки второй раз не добавляется
const addSamples = (current, upload, rows) => {
	const data = dataOf(current);
	let next = data.nextSampleId;
	const fresh = rowsOf(upload, rows)
		.filter((row) => !data.samples.some((s) => s.uploadId === upload.meta.id && s.row === row.row))
		.slice(0, MAX_SAMPLES - data.samples.length)
		.map((row) => sampleFrom(upload, row, next++));
	// элемент, которого не было ни в одной пробе, сам не отмечается: специалист решает
	return { number: current.number, year: current.year, data: { ...data, samples: [...data.samples, ...fresh], nextSampleId: next }, added: fresh.length };
};

// Значения проб заново из самой свежей загрузки, где есть их маркировка. Загрузки читаются по одной, от новых
// к старым, и только пока есть ненайденные пробы. Если в загрузке маркировка встречается несколько раз, проба
// берётся по своей строке только из своей загрузки; в чужой такая маркировка — неоднозначность, значения не трогаем.
// Правки специалиста остаются: страница покажет, что в файле теперь другое. changes — что поменялось у отмеченных
// элементов, sources — пробы, которые возьмутся из другой загрузки или строки: по ним специалист видит, что
// совпавшая маркировка не чужая; manual — ручные правки, которые и после обновления печатаются вместо файла.
// Страница сначала показывает всё это и применяет только после подтверждения
const refreshSamples = (current, uploadIds, loadUpload) => {
	const data = dataOf(current);
	const changes = [], ambiguous = [], sources = [];
	const found = new Map();
	const pending = new Set(data.samples.map((s) => s.id));
	for (const id of uploadIds) {
		if (!pending.size) break;
		const upload = loadUpload(id);
		if (!upload) continue;
		for (const s of data.samples.filter((x) => pending.has(x.id))) {
			const rows = upload.parsed.rows.filter((r) => r.mark === s.mark);
			if (!rows.length) continue;
			pending.delete(s.id);
			const row = rows.length === 1 ? rows[0] : upload.meta.id === s.uploadId ? rows.find((r) => r.row === s.row) : null;
			// из загрузки нужна только строка: книги целиком в памяти не копятся
			if (row) found.set(s.id, { meta: upload.meta, row });
			else ambiguous.push(`${s.label} (${upload.meta.name})`);
		}
	}
	const samples = data.samples.map((s) => {
		const hit = found.get(s.id);
		if (!hit) return s;
		if (hit.meta.id !== s.uploadId || hit.row.row !== s.row) {
			sources.push({ label: s.label, from: `${s.uploadName}, стр. ${s.row}`, to: `${hit.meta.name}, стр. ${hit.row.row}` });
		}
		for (const e of data.elements.filter((x) => x.included)) {
			const key = keyOf(e);
			const before = own(s.values, key) ?? null, after = own(hit.row.values, key) ?? null;
			if (before !== after) changes.push({ sampleId: s.id, key, label: s.label, element: e.name, before, after });
		}
		return { ...s, uploadId: hit.meta.id, uploadName: hit.meta.name, row: hit.row.row, values: hit.row.values };

	});
	const missing = data.samples.filter((s) => pending.has(s.id)).map((s) => s.label);
	const manual = [];
	for (const s of samples) {
		for (const e of data.elements.filter((x) => x.included)) {
			const key = keyOf(e), value = own(s.manual, key);
			if (value != null) manual.push({ sampleId: s.id, key, label: s.label, element: e.name, value, file: own(s.values, key) ?? null });
		}
	}
	return { number: current.number, year: current.year, data: { ...data, samples }, changes, missing, ambiguous, sources, manual };
};

// Что предложить первым номером года: для года перехода с Excel — следующий номер лаборатории, иначе 1
const suggestedFirst = (year) => defaults().firstNumbers?.[year] ?? 1;

module.exports = { newProtocol, applyEdit, addSamples, refreshSamples, InputError, todayRu, yearOf, suggestedFirst };
