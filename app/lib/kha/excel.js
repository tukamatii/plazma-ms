// Excel для протокола КХА: первая вкладка книги. Строка 1 — подписи столбцов (Li, Be…), столбец A —
// маркировка, ниже — по пробе в строке. Разбирается один раз при загрузке, дальше живёт как JSON.

const { plainValue } = require('../report');

const MAX_ROWS = 500;
const MAX_COLUMNS = 200;
const MAX_TEXT = 50;
// Подпись столбца — символ элемента; длиннее — мусор, который раздувал бы разобранную загрузку
const MAX_HEADER = 30;

const pad2 = (n) => String(n).padStart(2, '0');
const formatDate = (d) => `${pad2(d.getUTCDate())}.${pad2(d.getUTCMonth() + 1)}.${d.getUTCFullYear()}`;

// Значение ячейки для JSON: число как есть, дата — «28.11.2026», остальное — обрезанный текст; пусто и ошибка — null
const cellOf = (cell) => {
	let v = plainValue(cell && cell.value);
	// ссылка: { text, hyperlink }, текст ссылки бывает и rich text
	if (v && typeof v === 'object' && !(v instanceof Date)) v = 'text' in v ? plainValue(v.text) : null;
	if (v == null) return null;
	if (typeof v === 'number') return Number.isFinite(v) ? v : null;
	if (v instanceof Date) return formatDate(v);
	const text = String(v).trim().slice(0, MAX_TEXT);
	return text === '' ? null : text;
};

// { sheet, headers: ['Li', …], rows: [{ row, mark, values: { Li: 1.2, Be: '< 0.03', B: null } }], duplicates, tooMany }.
// В values есть все подписи файла: null — столбец есть, ячейка пустая. Строка без маркировки или без
// единого значения — не проба (внизу листа бывают номера строк 6, 7, 8 без данных)
const parseWorkbook = (workbook) => {
	const sheet = workbook.worksheets[0];
	if (!sheet) return { sheet: '', headers: [], rows: [], duplicates: [], tooMany: false };
	const columns = [], duplicates = [];
	const lastColumn = Math.min(sheet.columnCount, MAX_COLUMNS);
	for (let col = 2; col <= lastColumn; col++) {
		const label = cellOf(sheet.findCell(1, col));
		if (label === null) continue;
		const header = String(label).slice(0, MAX_HEADER);
		if (columns.some((c) => c.header === header)) {
			if (!duplicates.includes(header)) duplicates.push(header);
			continue;
		}
		columns.push({ col, header });
	}
	const rows = [];
	let tooMany = false;
	for (let row = 2; row <= sheet.rowCount; row++) {
		const mark = cellOf(sheet.findCell(row, 1));
		if (mark === null) continue;
		const values = Object.fromEntries(columns.map(({ col, header }) => [header, cellOf(sheet.findCell(row, col))]));
		if (Object.values(values).every((v) => v === null)) continue;
		if (rows.length === MAX_ROWS) {
			tooMany = true;
			break;
		}
		rows.push({ row, mark: String(mark), values });
	}
	return { sheet: sheet.name, headers: columns.map((c) => c.header), rows, duplicates, tooMany };
};

module.exports = { parseWorkbook, MAX_ROWS };
