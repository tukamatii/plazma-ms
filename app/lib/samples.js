// Пробы загруженного файла: строки ниже строки-шаблона на листе маркировки.
// Элементы настроены на строку-шаблон; для пробы из строки N читается строка N, а формулы,
// ссылающиеся на шаблон (солёность, фосфат), считаются заново так, будто проба стоит на его месте.

const { getCell, plainValue, cellValue, computeDia, isSection, hiddenWhenEmpty } = require('./report');
const { evaluate, FormulaError } = require('./formula');

const MAX_SAMPLES = 200;
const MAX_FORMULA_DEPTH = 50;
// Бюджет чтений ячеек на пробу: формулы, ссылающиеся друг на друга диапазонами, иначе считаются
// экспоненциально долго. Это не FormulaError, поэтому IFERROR его не перехватит
const MAX_CELL_READS = 50000;
class BudgetExceeded extends Error {}
const EDIT_FIELDS = ['number', 'zakaz4ik', 'dateOtb', 'obem', 'comment', 'compareUpload', 'compareMark'];
// Строка 1 листа — подписи столбцов прибора (Na, Mg…): по ним видно, что столбцы не съехали
const LABEL_ROW = 1;
const MARK = /^(.*?)(\d{1,2})\.(\d{1,2})\.(\d{4})\s*(.*)$/s;

const pad2 = (s) => s.padStart(2, '0');
const formatDate = (d) => `${pad2(String(d.getUTCDate()))}.${pad2(String(d.getUTCMonth() + 1))}.${d.getUTCFullYear()}`;

// «1М23.11.2026 Семенов 9981» → дата отбора «23.11.2026», заказчик «Семенов 9981»
const parseMark = (mark) => {
	const m = MARK.exec(mark);
	if (!m) return { zakaz4ik: '', dateOtb: '', obem: '' };
	return { zakaz4ik: m[5].trim(), dateOtb: `${pad2(m[2])}.${pad2(m[3])}.${m[4]}`, obem: '' };
};

// Значения пробы по умолчанию: из маркировки и номер отчёта «240-26», выданный при загрузке
// Заключение и сравнение из маркировки не берутся: по умолчанию пусто
const defaultsOf = (mark, numbers) => ({ number: numbers.get(mark) ?? '', comment: '', compareUpload: '', compareMark: '', ...parseMark(mark) });

// Год номера отчёта — из даты отчёта «28.11.2026», без неё — текущий год по Москве
const reportYear = (common, now = new Date()) => Number(/(\d{4})\s*$/.exec(String(common.date ?? ''))?.[1])
	|| Number(now.toLocaleDateString('en-CA', { timeZone: 'Europe/Moscow' }).slice(0, 4));

const templateRowOf = (common) => (/^\s*\d+\s*$/.test(String(common.markRow ?? '')) ? Number(common.markRow) : 0);

const markAt = (workbook, common, row) => {
	const v = cellValue(workbook, common.markPage, common.markCol, row);
	return (v instanceof Date ? formatDate(v) : String(v ?? '')).trim();
};

// { samples: [{ row, mark }], warning: null | 'bad-template' | 'sheet-missing' | 'too-many' }
const findSamples = (workbook, common) => {
	const templateRow = templateRowOf(common);
	if (!templateRow) return { samples: [], warning: 'bad-template' };
	const sheet = workbook.getWorksheet(common.markPage);
	if (!sheet) return { samples: [], warning: 'sheet-missing' };

	const samples = [];
	for (let row = templateRow + 1; row <= sheet.rowCount; row++) {
		const mark = markAt(workbook, common, row);
		if (!mark) continue;
		if (samples.length === MAX_SAMPLES) return { samples, warning: 'too-many' };
		samples.push({ row, mark });
	}
	if (!samples.length) samples.push({ row: templateRow, mark: markAt(workbook, common, templateRow) });
	return { samples, warning: null };
};

// Читатель ячеек пробы. Для самой строки-шаблона — значения, посчитанные Excel, как в 2.0.0.
// Формулу, которую не посчитать (функция не поддерживается, ошибка Excel, цикл, исчерпан бюджет),
// читаем как null — «нет данных». Ошибка ячейки запоминается, второй раз её не считаем
const cellReader = (workbook, common, sampleRow) => {
	const templateRow = templateRowOf(common);
	if (sampleRow === templateRow) return (page, col, row) => cellValue(workbook, page, col, row);

	const values = new Map(), errors = new Map(), inProgress = new Set();
	let reads = 0;
	// depth 0 — ячейка элемента: их число ограничено списком элементов, поэтому они читаются всегда
	const read = (page, col, row, depth) => {
		reads++;
		if (depth > 0 && reads > MAX_CELL_READS) throw new BudgetExceeded();
		if (depth > MAX_FORMULA_DEPTH) throw new FormulaError('#REF!');
		const actualRow = page === common.markPage && Number(row) === templateRow ? sampleRow : row;
		const key = `${page}!${col}!${actualRow}`;
		if (values.has(key)) return values.get(key);
		if (errors.has(key)) throw errors.get(key);
		const cell = getCell(workbook, page, col, actualRow);
		if (!cell || !cell.formula) return plainValue(cell && cell.value);
		if (reads > MAX_CELL_READS) throw new BudgetExceeded();
		if (inProgress.has(key)) throw new FormulaError('#REF!');
		inProgress.add(key);
		try {
			const value = evaluate(cell.formula, { sheet: page, getCell: (s, c, r) => read(s, c, r, depth + 1) });
			values.set(key, value);
			return value;
		} catch (e) {
			if (e instanceof FormulaError) errors.set(key, e);
			throw e;
		} finally {
			inProgress.delete(key);
		}
	};
	return (page, col, row) => {
		try {
			return read(page, col, row, 0);
		} catch (e) {
			if (e instanceof FormulaError || e instanceof BudgetExceeded) return null;
			throw e;
		}
	};
};

// hidden — необязательные элементы без данных: в «нет данных» итога они не попадают
// Итог пробы и перечень показателей вне нормы для её карточки — тем же расчётом, что PDF
const countStatuses = (elements, read) => {
	const counts = { ok: 0, high: 0, low: 0, below: 0, nodata: 0, invalid: 0, hidden: 0 };
	const outside = [];
	for (const dia of elements) {
		if (isSection(dia)) continue;
		const calc = computeDia(dia, read);
		counts[hiddenWhenEmpty(dia, calc) ? 'hidden' : calc.status]++;
		if (calc.status === 'high' || calc.status === 'low') outside.push({ name: dia.name, display: calc.display, unit: dia.unit ?? '', status: calc.status });
	}
	return { counts, outside };
};

// deleted — row → маркировка удалённых проб; проба скрыта, только если в её строке та же маркировка
const withEdits = (sample, edits, numbers, deleted = new Map()) => {
	const defaults = defaultsOf(sample.mark, numbers);
	const edit = edits.get(sample.mark) || {};
	const fields = Object.fromEntries(EDIT_FIELDS.map((f) => [f, edit[f] ?? defaults[f]]));
	return { ...sample, ...fields, include: edit.selected === true, deleted: deleted.get(sample.row) === sample.mark };
};

// Пробы с правками и итогом по статусам элементов
const buildSamples = (workbook, { elements, common }, edits, numbers, deleted) => {
	const { samples, warning } = findSamples(workbook, common);
	return {
		warning,
		samples: samples.map((sample) => {
			const read = cellReader(workbook, common, sample.row);
			return { ...withEdits(sample, edits, numbers, deleted), ...countStatuses(elements, read) };
		}),
	};
};

const findSample = (workbook, common, row) => findSamples(workbook, common).samples.find((s) => s.row === row) || null;

const cellKey = (dia) => `${dia.page}!${String(dia.col ?? '').trim().toUpperCase()}${String(dia.row ?? '').trim()}`;

// Значения пробы по списку элементов; раздел — строка без значения
const sampleValues = (workbook, { elements, common }, row) => {
	const read = cellReader(workbook, common, row);
	return elements.map((dia) => {
		if (isSection(dia)) return { name: dia.name, section: true };
		const { status, statusText, display, value } = computeDia(dia, read);
		return { name: dia.name, unit: dia.unit, cell: cellKey(dia), status, statusText, display, value };
	});
};

// Прошлое значение к каждому элементу текущего списка: по названию (без тегов и регистра), иначе по ячейке.
// Нет пары — null
const pairPrevious = (current, previous) => {
	const key = (name) => String(name ?? '').replace(/<[^>]*>/g, '').trim().toLowerCase();
	const measured = previous.filter((v) => !v.section);
	return current.map((v) => (v.section ? null
		: measured.find((p) => key(p.name) === key(v.name)) || measured.find((p) => p.cell === v.cell) || null));
};

// Подписи столбцов из строки 1 для ячеек элементов: { 'Results!E': 'Na' }
const columnLabels = (workbook, elements) => {
	const labels = {};
	for (const dia of elements) {
		if (isSection(dia)) continue;
		const col = String(dia.col ?? '').trim().toUpperCase();
		const v = cellValue(workbook, dia.page, col, LABEL_ROW);
		labels[`${dia.page}!${col}`] = (v instanceof Date ? formatDate(v) : String(v ?? '')).trim();
	}
	return labels;
};

// Столбцы, чья подпись изменилась с прошлой загрузки: элементы читают ячейку по букве,
// и сдвиг столбцов в Excel молча подставил бы в отчёт чужое значение. Новая подпись на пустом месте — не сдвиг
const labelChanges = (before, after, elements) => {
	const changes = [];
	for (const dia of elements) {
		if (isSection(dia)) continue;
		const key = `${dia.page}!${String(dia.col ?? '').trim().toUpperCase()}`;
		if (before[key] && before[key] !== after[key] && !changes.some((c) => c.column === key)) {
			changes.push({ column: key, name: dia.name, before: before[key], after: after[key] || '' });
		}
	}
	return changes;
};

// Шапка и читатель для PDF пробы: общие поля + поля пробы
const sampleReport = (workbook, { common }, sample) => ({
	rep: { ...common, number: sample.number, zakaz4ik: sample.zakaz4ik, dateOtb: sample.dateOtb, obem: sample.obem, mark: sample.mark, comment: sample.comment },
	read: cellReader(workbook, common, sample.row),
});

// Ввод страницы → правка для хранилища: поле, равное значению по умолчанию, хранится как null
const toEdit = (input, numbers) => {
	const mark = String(input.mark ?? '').trim();
	const defaults = defaultsOf(mark, numbers);
	const edit = { mark, selected: input.include === true };
	for (const f of EDIT_FIELDS) {
		const v = input[f] == null ? defaults[f] : String(input[f]);
		edit[f] = v === defaults[f] ? null : v;
	}
	// сравнение — только целиком: номер загрузки и маркировка пробы в ней
	if (!/^[1-9]\d{0,9}$/.test(edit.compareUpload ?? '') || !String(edit.compareMark ?? '').trim()) edit.compareUpload = edit.compareMark = null;
	return edit;
};

module.exports = {
	MAX_SAMPLES, parseMark, reportYear, findSamples, findSample, cellReader, buildSamples, withEdits, cellKey, sampleValues, pairPrevious,
	columnLabels, labelChanges, sampleReport, toEdit,
};
