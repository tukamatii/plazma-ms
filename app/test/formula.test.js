const test = require('node:test');
const assert = require('node:assert/strict');
const { evaluate, FormulaError } = require('../lib/formula');

const sheet = {
	'Results!E4': 10500, 'Results!K4': 20600, 'Results!I4': '< 50', 'Results!I5': 55,
	'Results!BI2': 10500, 'Results!BJ2': 19500, 'Results!A1': 'Data File', 'Results!B1': 'Li',
	'Лист 2!A1': 7,
};
const calc = (formula, cells = sheet) => evaluate(formula, { sheet: 'Results', getCell: (s, c, r) => cells[`${s}!${c}${r}`] ?? null });
const fails = (formula, code) => assert.throws(() => calc(formula), (e) => e instanceof FormulaError && e.code === code);

test('арифметика, приоритеты, унарный минус и проценты', () => {
	assert.equal(calc('1+2*3'), 7);
	assert.equal(calc('(1+2)*3'), 9);
	assert.equal(calc('2^3^2'), 64);
	assert.equal(calc('-2^2'), 4);
	assert.equal(calc('=10/4'), 2.5);
	assert.equal(calc('50%'), 0.5);
	assert.equal(calc('1e3+1'), 1001);
});

test('ссылки, $ и другой лист', () => {
	assert.equal(calc('E4/BI2*35'), 35);
	assert.equal(calc('$E$4+0'), 10500);
	assert.equal(calc("'Лист 2'!A1*2"), 14);
	assert.equal(calc('Z99+1'), 1);
});

test('текст: склейка и сравнение без учёта регистра', () => {
	assert.equal(calc('"a"&1&TRUE'), 'a1TRUE');
	assert.equal(calc('"ABC"="abc"'), true);
	assert.equal(calc('I4="< 50"'), true);
	assert.equal(calc('1<"a"'), true);
	assert.equal(calc('Z1=""'), true);
	assert.equal(calc('"5"+1'), 6);
});

test('агрегаты по диапазону берут только числа', () => {
	assert.equal(calc('SUM(E4:K4)'), 31100);
	assert.equal(calc('AVERAGE(A1:B1, 4)'), 4);
	assert.equal(calc('MIN(BI2:BJ2)'), 10500);
	assert.equal(calc('MAX(BI2:BJ2, 20000)'), 20000);
	fails('AVERAGE(A1:B1)', '#DIV/0!');
});

test('ROUND как в Excel', () => {
	assert.equal(calc('ROUND(2.675, 2)'), 2.68);
	assert.equal(calc('ROUND(-2.5, 0)'), -3);
	assert.equal(calc('ROUND(1234, -2)'), 1200);
	assert.equal(calc('ROUND(35.987, 2-INT(LOG10(ABS(35.987))))'), 36);
	assert.equal(calc('INT(-1.5)'), -2);
	assert.equal(calc('SQRT(16)'), 4);
});

test('IF и IFERROR ленивые', () => {
	assert.equal(calc('IF(I4="< 50","< 0.15",I4*3/1000)'), '< 0.15');
	assert.equal(calc('IF(I5="< 50","< 0.15",I5*3/1000)'), 0.165);
	assert.equal(calc('IF(1>2, 1)'), false);
	assert.equal(calc('IFERROR(1/0, "нет")'), 'нет');
	assert.equal(calc('IFERROR(I4*3, -1)'), -1);
	assert.equal(calc('AND(1, TRUE, 2>1)'), true);
	assert.equal(calc('OR(0, FALSE)'), false);
	assert.equal(calc('NOT(0)'), true);
});

test('диапазон больше лимита — #REF! без перебора ячеек', () => {
	let reads = 0;
	const counting = (formula) => evaluate(formula, { sheet: 'Results', getCell: () => (reads++, 1) });
	assert.throws(() => counting('SUM(A1:A1048576)'), (e) => e instanceof FormulaError && e.code === '#REF!');
	assert.throws(() => counting('SUM(A1:XFD100)'), (e) => e instanceof FormulaError && e.code === '#REF!');
	assert.equal(reads, 0);
	assert.equal(counting('IFERROR(SUM(A1:A1048576), -1)'), -1);
	assert.equal(counting('SUM(A1:J1000)'), 10000);
});

test('ошибки Excel', () => {
	fails('1/0', '#DIV/0!');
	fails('I4*3', '#VALUE!');
	fails('VLOOKUP(1, A1:B2, 2)', '#NAME?');
	fails('LOG10(0)', '#NUM!');
	fails('1+', '#NAME?');
	fails('(1', '#NAME?');
	fails('1 2', '#NAME?');
});
