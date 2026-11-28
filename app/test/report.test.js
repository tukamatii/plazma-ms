const test = require('node:test');
const assert = require('node:assert/strict');
const { SCALE, toNum, num, parseCell, computeDia, plainValue } = require('../lib/report');

const dia = (over = {}) => ({ name: 'Натрий', page: 'Results', col: 'E', row: '4', factor: '1', unit: 'г/л', min: '10', max: '12', ocean: '', margin: '0', ...over });
const cell = (value) => () => value;
const inScale = (scale) => Object.values(scale).every((v) => Number.isFinite(v) && v >= 0 && v <= SCALE);

test('toNum: запятая, знак, экспонента, пробелы; hex, единицы и бесконечность — не числа', () => {
	assert.equal(toNum('1,5'), 1.5);
	assert.equal(toNum('-2e3'), -2000);
	assert.equal(toNum(' 1 000 '), 1000);
	assert.equal(toNum(7), 7);
	for (const bad of ['0x10', '12 mg', 'Infinity', '', '1.2.3', null, undefined, Infinity, NaN]) assert.ok(Number.isNaN(toNum(bad)), String(bad));
});

test('num: пустое или не число — значение по умолчанию', () => {
	assert.equal(num('', 5), 5);
	assert.equal(num('abc', 1), 1);
	assert.equal(num('3,5', 1), 3.5);
	assert.equal(num(undefined), 0);
});

test('parseCell: число, текст с «<» и «≤», пусто и прочее', () => {
	assert.deepEqual(parseCell(5), { value: 5, text: '5', below: false });
	assert.deepEqual(parseCell(' < 0.1 '), { value: 0.1, text: '< 0.1', below: true });
	assert.deepEqual(parseCell('≤ 2'), { value: 2, text: '≤ 2', below: true });
	assert.deepEqual(parseCell('1,5'), { value: 1.5, text: '1,5', below: false });
	for (const empty of ['', '   ', 'н/д', null, true, new Date(), { a: 1 }, Infinity]) assert.equal(parseCell(empty).value, null);
});

test('plainValue: результат формулы, rich text, ошибка Excel', () => {
	assert.equal(plainValue({ formula: 'A1*2', result: 4 }), 4);
	assert.equal(plainValue({ sharedFormula: 'A1', result: 'x' }), 'x');
	assert.equal(plainValue({ richText: [{ text: '1М' }, { text: '23' }] }), '1М23');
	assert.equal(plainValue({ formula: '1/0', result: { error: '#DIV/0!' } }), null);
	assert.equal(plainValue(undefined), null);
});

test('computeDia: норма, ниже и выше нормы', () => {
	const ok = computeDia(dia(), cell(11));
	assert.equal(ok.status, 'ok');
	assert.equal(ok.statusText, 'Норма');
	assert.equal(ok.display, '11');
	assert.ok(inScale(ok.scale));

	const low = computeDia(dia(), cell(9.87));
	assert.equal(low.status, 'low');
	assert.equal(low.statusText, 'Пониженное содержание');
	assert.ok(inScale(low.scale));

	const high = computeDia(dia(), cell(1e9));
	assert.equal(high.status, 'high');
	assert.ok(inScale(high.scale));
});

test('computeDia: множитель и округление до 3 знаков', () => {
	assert.equal(computeDia(dia({ factor: '0.001' }), cell(10500)).display, '10.5');
	assert.equal(computeDia(dia({ factor: '1', min: '0', max: '1' }), cell(1 / 3)).display, '0.333');
	assert.equal(computeDia(dia({ factor: '' }), cell(11)).status, 'ok');
	assert.equal(computeDia(dia({ factor: '2,5', min: '0', max: '100' }), cell('4')).display, '10');
});

test('computeDia: значащие цифры — округление половины от нуля, ноли в конце, без экспоненты', () => {
	const shown = (value, digits = '3') => computeDia(dia({ min: '0', max: '100000', digits }), cell(value)).display;
	const cases = [[222.56, '223'], [147.66, '148'], [1234.567, '1230'], [99.96, '100'], [2.001, '2.00'], [0.012345, '0.0123'], [2.675, '2.68'], [0, '0'], [222.5, '223']];
	for (const [value, expected] of cases) assert.equal(shown(value), expected, String(value));
	assert.equal(computeDia(dia({ min: '-1000', max: '0', digits: '3' }), cell(-222.56)).display, '-223');
	assert.equal(shown(1234.567, '1'), '1000');
	assert.equal(shown(1234.567, '5'), '1234.6');
	// без промежуточного округления до 3 знаков: 1.2345 → 1.23, а не 1.235 → 1.24
	assert.equal(shown(1.2345), '1.23');
	assert.equal(computeDia(dia({ min: '0', max: '100', factor: '2.14', digits: '3' }), cell('104')).display, '223');
});

test('computeDia: статус и шкала — по округлённому значению', () => {
	const r = computeDia(dia({ min: '100', max: '1000', digits: '3' }), cell(1004.8));
	assert.deepEqual([r.status, r.value, r.display], ['ok', 1000, '1000']);
	assert.equal(r.scale.circlePos, 0);
	assert.equal(computeDia(dia({ min: '100', max: '1000' }), cell(1004.8)).status, 'high');
});

test('computeDia: пустые или отсутствующие цифры — до 3 знаков после запятой, как раньше', () => {
	for (const digits of ['', undefined]) {
		assert.equal(computeDia(dia({ min: '0', max: '10000', digits }), cell(1234.5678)).display, '1234.568');
	}
	const below = computeDia(dia({ min: '0', max: '0.15', digits: '3' }), cell('< 0.15'));
	assert.deepEqual([below.status, below.display], ['below', '< 0.15']);
});

test('computeDia: «менее предела определения» показывается текстом ячейки', () => {
	const below = computeDia(dia({ min: '0', max: '0.15' }), cell('< 0.15'));
	assert.equal(below.status, 'below');
	assert.equal(below.display, '< 0.15');
	assert.equal(below.value, null);
});

test('computeDia: нет данных', () => {
	for (const v of [null, '', 'нет', new Date()]) {
		const r = computeDia(dia(), cell(v));
		assert.equal(r.status, 'nodata');
		assert.equal(r.scale, null);
	}
});

test('computeDia: ошибка в настройках', () => {
	const badDigits = ['0', '16', '3.5', 'abc', '-3', ' 3'].map((digits) => ({ digits }));
	for (const bad of [{ min: '12', max: '10' }, { min: 'x' }, { max: '' }, { factor: 'abc' }, ...badDigits]) {
		const r = computeDia(dia(bad), cell(11));
		assert.equal(r.status, 'invalid', JSON.stringify(bad));
		assert.equal(r.statusText, 'Проверьте настройки элемента');
	}
});

test('computeDia: значение на границе — норма; мин = макс', () => {
	assert.equal(computeDia(dia({ min: '10', max: '12' }), cell(10)).status, 'ok');
	assert.equal(computeDia(dia({ min: '10', max: '12' }), cell(12)).status, 'ok');
	assert.deepEqual([5, 4, 6].map((v) => computeDia(dia({ min: '5', max: '5' }), cell(v)).status), ['ok', 'low', 'high']);
});

// Шкала справа налево, 0…SCALE: минимум у правого края, максимум у левого
test('computeDia: положение кружка и краёв шкалы', () => {
	const at = (v) => computeDia(dia({ min: '10', max: '12' }), cell(v)).scale;
	assert.deepEqual([at(10).circlePos, at(11).circlePos, at(12).circlePos], [SCALE, SCALE / 2, 0]);
	// ниже минимума на треть диапазона до значения: левый край на 2/3 шкалы, кружок у правого края
	assert.ok(Math.abs(at(9).leftScalePos - SCALE * 2 / 3) < 1e-9);
	assert.equal(at(9).circlePos, SCALE);
	// выше максимума: правый край на треть, кружок у левого края
	assert.ok(Math.abs(at(13).rightScalePos - SCALE / 3) < 1e-9);
	assert.equal(at(13).circlePos, 0);
});

test('computeDia: мин = макс не ломает шкалу', () => {
	for (const v of [5, 4, 6]) assert.ok(inScale(computeDia(dia({ min: '5', max: '5' }), cell(v)).scale));
});

test('computeDia читает ячейку элемента', () => {
	const calls = [];
	computeDia(dia({ page: 'Лист', col: 'BK', row: '3' }), (...args) => calls.push(args));
	assert.deepEqual(calls, [['Лист', 'BK', '3']]);
});

test('computeDia: пустой минимум — только верхний предел, «пониженного» не бывает', () => {
	for (const min of ['', ' ', undefined]) {
		const low = computeDia(dia({ min, max: '5' }), cell(0.3));
		assert.equal(low.status, 'ok', JSON.stringify(min));
		assert.ok(inScale(low.scale));
		assert.equal(computeDia(dia({ min, max: '5' }), cell(7)).status, 'high');
	}
	assert.equal(computeDia(dia({ min: '', max: '' }), cell(1)).status, 'invalid');
	assert.equal(computeDia(dia({ min: '0.5', max: '5' }), cell(0.3)).status, 'low');
});
