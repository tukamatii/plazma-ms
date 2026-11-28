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

// Значащие цифры элемента: пусто — прежнее округление до 3 знаков после запятой, иначе целое 1…15
const DIGITS = /^(?:[1-9]|1[0-5])$/;
const digitsOf = (v) => (v == null || v === '' ? null : DIGITS.test(String(v)) ? Number(v) : NaN);

// Половина от нуля, как ROUND в Excel: toPrecision(15) убирает хвосты вроде 2.675 → 2.67499…,
// последний toPrecision — остаток деления вроде 1229.9999999999998
const roundSig = (x, digits) => {
	if (x === 0) return 0;
	const f = 10 ** (digits - 1 - Math.floor(Math.log10(Math.abs(x))));
	const r = (Math.sign(x) * Math.round(Number((Math.abs(x) * f).toPrecision(15)))) / f;
	return Number(r.toPrecision(digits));
};
// 2.00 — ноли в конце тоже значащие; 1.23e+3 печатается как 1230
const formatSig = (v, digits) => {
	if (v === 0) return '0';
	const s = v.toPrecision(digits);
	return s.includes('e') ? String(v) : s;
};
const clamp = (v, lo, hi) => Math.min(Math.max(v, lo), hi);

const STATUS_TEXT = {
	ok: 'Норма',
	low: 'Пониженное содержание',
	high: 'Превышение',
	below: 'Менее предела определения методики',
	nodata: '',
	invalid: 'Проверьте настройки элемента',
};

// Раздел — строка-заголовок в списке элементов: без ячейки и значения
const isSection = (dia) => dia.kind === 'section';
// Необязательный элемент (нитрат, нитрит, аммоний — их меряют не в каждой пробе): без данных
// не печатается в PDF и не считается в «нет данных» итога; на странице виден как обычно
const hiddenWhenEmpty = (dia, calc) => dia.optional === '1' && calc.status === 'nodata';

// status: ok | low | high | below | nodata | invalid; display — текст на плашке; scale — позиции шкалы
// в единицах старого шаблона (0…283 справа налево). read(page, col, row) — значение ячейки пробы.
// Пустой минимум — только верхний предел (токсичные элементы): «пониженного» не бывает, шкала от 0
const computeDia = (dia, read) => {
	const noMin = String(dia.min ?? '').trim() === '';
	const max = toNum(dia.max), min = noMin ? Math.min(0, max) : toNum(dia.min);
	const factor = num(dia.factor, 1), digits = digitsOf(dia.digits);
	if (Number.isNaN(min) || Number.isNaN(max) || min > max || Number.isNaN(toNum(dia.factor === '' ? 1 : dia.factor)) || Number.isNaN(digits)) {
		return { status: 'invalid', statusText: STATUS_TEXT.invalid, value: null, display: 'ошибка в настройках', scale: null };
	}

	const cell = parseCell(read(dia.page, dia.col, dia.row));
	if (cell.value === null) return { status: 'nodata', statusText: STATUS_TEXT.nodata, value: null, display: 'нет данных', scale: null };

	// статус и шкала — по тому же числу, что напечатано
	const val = digits ? roundSig(cell.value * factor, digits) : Math.round(cell.value * factor * 1000) / 1000;
	let status = 'ok';
	if (min > val && !noMin) status = 'low';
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
		display: cell.below ? cell.text : digits ? formatSig(val, digits) : String(val),
		scale,
	};
};

module.exports = { SCALE, STATUS_TEXT, toNum, num, getCell, plainValue, cellValue, parseCell, isSection, hiddenWhenEmpty, computeDia };
