// Расчёт строки отчёта по настройкам элемента и загруженной книге Excel.
// Один и тот же результат идёт в предпросмотр на странице и в PDF.

const SCALE = 283;

// Число из ячейки или поля настроек: запятая или точка, знак, экспонента; hex, Infinity и «12 mg» — не числа
const NUMBER = /^-?\d+(?:[.,]\d+)?(?:[eE][-+]?\d+)?$/;
const toNum = (v) => {
	if (typeof v === 'number') return Number.isFinite(v) ? v : NaN;
	const s = String(v ?? '').replace(/\s/g, '');
	if (!NUMBER.test(s)) return NaN;
	const n = Number(s.replace(',', '.'));
	return Number.isFinite(n) ? n : NaN;
};
// Для необязательных полей: пустое или не число — fallback
const num = (v, fallback = 0) => {
	const n = toNum(v);
	return Number.isNaN(n) ? fallback : n;
};

// Дефис между столбцом и строкой: ExcelJS обрывает адрес на нём, и «E4» + «4» не станет E44.
// findCell, а не getCell: getCell создаёт пустую ячейку, и чтение большого диапазона съест память
const getCell = (workbook, page, col, row) => {
	try {
		return workbook.getWorksheet(page).findCell(col + '-' + row) || null;
	} catch (e) {
		return null;
	}
};

// Значение ячейки: формула — её посчитанный результат, rich text — склеенный текст, ошибка — null
const plainValue = (v) => {
	if (v && typeof v === 'object' && ('formula' in v || 'sharedFormula' in v)) v = v.result;
	if (v && typeof v === 'object' && Array.isArray(v.richText)) v = v.richText.map((t) => t.text).join('');
	if (v && typeof v === 'object' && 'error' in v) v = null;
	return v ?? null;
};

const cellValue = (workbook, page, col, row) => {
	const cell = getCell(workbook, page, col, row);
	return cell ? plainValue(cell.value) : null;
};

// { value, text, below }: value — число или null (нет данных), below — «< предела определения» (пишут и «≤»)
const parseCell = (v) => {
	if (typeof v === 'number') return Number.isFinite(v) ? { value: v, text: String(v), below: false } : { value: null };
	if (typeof v !== 'string') return { value: null };
	const text = v.trim();
	const below = /[<≤]/.test(text);
	const value = toNum(text.replace(/[<≤]/g, ''));
	if (text === '' || Number.isNaN(value)) return { value: null };
	return { value, text, below };
};

const ratio = (a, b) => (b ? a / b : 0);
const clamp = (v, lo, hi) => Math.min(Math.max(v, lo), hi);

const STATUS_TEXT = {
	ok: 'Норма',
	low: 'Пониженное содержание',
	high: 'Превышение',
	below: 'Менее предела определения методики',
	nodata: '',
	invalid: 'Проверьте мин, макс и множитель',
};

// status: ok | low | high | below | nodata | invalid; display — текст на плашке; scale — позиции шкалы
// в единицах старого шаблона (0…283 справа налево). read(page, col, row) — значение ячейки пробы
const computeDia = (dia, read) => {
	const min = toNum(dia.min), max = toNum(dia.max), factor = num(dia.factor, 1);
	if (Number.isNaN(min) || Number.isNaN(max) || min > max || Number.isNaN(toNum(dia.factor === '' ? 1 : dia.factor))) {
		return { status: 'invalid', statusText: STATUS_TEXT.invalid, value: null, display: 'ошибка в настройках', scale: null };
	}

	const cell = parseCell(read(dia.page, dia.col, dia.row));
	if (cell.value === null) return { status: 'nodata', statusText: STATUS_TEXT.nodata, value: null, display: 'нет данных', scale: null };

	const val = Math.round(cell.value * factor * 1000) / 1000;
	let status = 'ok';
	if (min > val) status = 'low';
	if (max < val) status = 'high';
	if (cell.below) status = 'below';

	let leftScalePos = SCALE, rightScalePos = 0, centerWidth = SCALE, centerPos = 0, circlePos = SCALE;
	if (min <= val && max >= val) {
		circlePos = SCALE - SCALE * ratio(val - min, max - min);
	} else if (min > val) {
		leftScalePos = SCALE - SCALE * ratio(min - val, max - val);
		centerWidth = leftScalePos;
	} else if (max < val) {
		circlePos = 0;
		rightScalePos = SCALE - SCALE * ratio(max - min, val - min);
		centerWidth = SCALE - rightScalePos;
		centerPos = rightScalePos;
	}
	const scale = Object.fromEntries(Object.entries({ leftScalePos, rightScalePos, centerWidth, centerPos, circlePos })
		.map(([k, v]) => [k, clamp(Number.isFinite(v) ? v : 0, 0, SCALE)]));

	return {
		status,
		statusText: STATUS_TEXT[status],
		value: cell.below ? null : val,
		display: cell.below ? cell.text : String(val),
		scale,
	};
};

module.exports = { SCALE, STATUS_TEXT, toNum, num, getCell, plainValue, cellValue, parseCell, computeDia };
