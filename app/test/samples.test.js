const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const ExcelJS = require('exceljs');
const elements = require('../defaults/dia.json');
const {
	parseMark, reportYear, findSamples, buildSamples, sampleValues, sampleReport, toEdit, cellReader, pairPrevious, columnLabels, labelChanges, MAX_SAMPLES,
} = require('../lib/samples');
const { renderReport } = require('../lib/pdf');

const common = { markPage: 'Results', markCol: 'A', markRow: '4', date: '01.12.2026', dataAnalize: '', pribor: '' };
const load = async () => {
	const workbook = new ExcelJS.Workbook();
	await workbook.xlsx.readFile(path.join(__dirname, 'fixtures', 'results.xlsx'));
	return workbook;
};
const valueOf = (values, prefix) => values.find((v) => v.name.startsWith(prefix));

// Солёность и фосфат так, как их считает Excel, если строку пробы скопировать в строку 4
const ROUND = (x, d) => Math.sign(x) * Math.round(Number((Math.abs(x) * 10 ** d).toPrecision(15))) / 10 ** d;
const salinity = (na, cl) => {
	const avg = (na / 10500 * 35 + cl / 19500 * 35) / 2;
	return ROUND(avg, 2 - Math.floor(Math.log10(Math.abs(avg))));
};

test('разбор маркировки', () => {
	assert.deepEqual(parseMark('1М23.11.2026 Семенов 9981'), { zakaz4ik: 'Семенов 9981', dateOtb: '23.11.2026', obem: '' });
	assert.deepEqual(parseMark('2М8.11.2026 Астана'), { zakaz4ik: 'Астана', dateOtb: '08.11.2026', obem: '' });
	assert.deepEqual(parseMark('403Б(С)-МР-450.23'), { zakaz4ik: '', dateOtb: '', obem: '' });
	assert.equal(parseMark('1М23.11.2026').zakaz4ik, '');
});

test('пробы фикстуры: строки 7–39, строки 4–6 пропущены', async () => {
	const { samples, warning } = findSamples(await load(), common);
	assert.equal(warning, null);
	assert.equal(samples.length, 33);
	assert.equal(samples[0].row, 7);
	assert.equal(samples.at(-1).row, 39);
	assert.equal(samples[0].mark, '1М23.11.2026 Клиент 1');
});

test('без проб ниже шаблона — одна проба из строки-шаблона', async () => {
	const workbook = await load();
	const sheet = workbook.getWorksheet('Results');
	for (let r = 5; r <= sheet.rowCount; r++) sheet.getCell('A' + r).value = null;
	const { samples } = findSamples(workbook, common);
	assert.deepEqual(samples.map((s) => s.row), [4]);
});

test('предупреждения: нет листа, плохая строка-шаблон, больше лимита', async () => {
	const workbook = await load();
	assert.equal(findSamples(workbook, { ...common, markPage: 'Нет' }).warning, 'sheet-missing');
	assert.equal(findSamples(workbook, { ...common, markRow: 'abc' }).warning, 'bad-template');
	const sheet = workbook.getWorksheet('Results');
	for (let r = 40; r < 40 + MAX_SAMPLES; r++) sheet.getCell('A' + r).value = 'проба ' + r;
	const { samples, warning } = findSamples(workbook, common);
	assert.equal(warning, 'too-many');
	assert.equal(samples.length, MAX_SAMPLES);
});

test('значения пробы читаются из её строки', async () => {
	const values = sampleValues(await load(), { elements, common }, 9);
	assert.equal(valueOf(values, 'Натрий').display, '9.87');
	assert.equal(valueOf(values, 'Хлорид').display, '18.5');
});

test('солёность и фосфат каждой пробы совпадают с формулами Excel', async () => {
	const workbook = await load();
	const sheet = workbook.getWorksheet('Results');
	for (const { row } of findSamples(workbook, common).samples) {
		const values = sampleValues(workbook, { elements, common }, row);
		const na = sheet.getCell('E' + row).value, cl = sheet.getCell('K' + row).value, p = sheet.getCell('I' + row).value;
		assert.equal(Number(valueOf(values, 'Ориентировочно').display), salinity(na, cl), `солёность, строка ${row}`);
		const po4 = valueOf(values, 'PO');
		if (p === '< 50') {
			assert.equal(po4.display, '< 0.15', `фосфат, строка ${row}`);
			assert.equal(po4.status, 'below');
		} else {
			assert.equal(Number(po4.display), Math.round(p * 3 / 1000 * 1000) / 1000, `фосфат, строка ${row}`);
		}
	}
});

test('P = 2700 → фосфат 8.1, превышение', async () => {
	const po4 = valueOf(sampleValues(await load(), { elements, common }, 31), 'PO');
	assert.equal(po4.display, '8.1');
	assert.equal(po4.status, 'high');
});

test('строка-шаблон берёт значения, посчитанные Excel', async () => {
	const values = sampleValues(await load(), { elements, common }, 4);
	assert.equal(valueOf(values, 'Ориентировочно').display, '36');
	assert.equal(valueOf(values, 'PO').display, '0.165');
});

test('неподдерживаемая формула — нет данных', async () => {
	const workbook = await load();
	workbook.getWorksheet('Results').getCell('BL3').value = { formula: 'VLOOKUP(I4,A1:B2,2)', result: 1 };
	assert.equal(valueOf(sampleValues(workbook, { elements, common }, 9), 'PO').status, 'nodata');
	assert.equal(cellReader(workbook, common, 9)('Results', 'BL', '3'), null);
});

test('год номера отчёта — из даты отчёта, без неё — текущий по Москве', () => {
	assert.equal(reportYear({ date: '28.11.2026' }), 2026);
	assert.equal(reportYear({ date: ' 3.1.2027 ' }), 2027);
	assert.equal(reportYear({ date: '' }, new Date('2026-12-31T21:30:00Z')), 2027);
	assert.equal(reportYear({}, new Date('2026-12-31T20:30:00Z')), 2026);
});

test('нитрат, нитрит и аммоний — из столбцов BN, BO, BP строки пробы, пусто — нет данных', async () => {
	const workbook = await load();
	const sheet = workbook.getWorksheet('Results');
	sheet.getCell('BN9').value = 12.5;
	sheet.getCell('BO9').value = '< 0.01';
	const values = sampleValues(workbook, { elements, common }, 9);
	assert.deepEqual([valueOf(values, 'NO<sub>3').display, valueOf(values, 'NO<sub>3').status], ['12.5', 'high']);
	assert.deepEqual([valueOf(values, 'NO<sub>2').display, valueOf(values, 'NO<sub>2').status], ['< 0.01', 'below']);
	assert.equal(valueOf(values, 'NH<sub>4').status, 'nodata');
	assert.equal(valueOf(sampleValues(workbook, { elements, common }, 10), 'NO<sub>3').status, 'nodata');
	// в итоге пробы пустые необязательные строки не попадают в «нет данных»
	const { samples } = buildSamples(workbook, { elements, common }, new Map(), new Map());
	const at = (row) => samples.find((s) => s.row === row).counts;
	assert.deepEqual([at(9).hidden, at(10).hidden], [1, 3]);
	// перечень вне нормы для карточки пробы: нитрат выше нормы, пустой аммоний туда не попадает
	const outside = samples.find((x) => x.row === 9).outside;
	assert.deepEqual(outside.find((v) => v.name.startsWith('NO<sub>3')), { name: valueOf(values, 'NO<sub>3').name, display: '12.5', unit: valueOf(values, 'NO<sub>3').unit, status: 'high' });
	assert.ok(!outside.some((v) => v.name.startsWith('NH<sub>4')));
});

test('правки поверх значений из маркировки и итоги', async () => {
	const edits = new Map([['1М23.11.2026 Клиент 1', { number: null, zakaz4ik: 'Иванов', dateOtb: null, obem: '120', selected: true }]]);
	const numbers = new Map([['1М23.11.2026 Клиент 1', '240-26']]);
	const { samples } = buildSamples(await load(), { elements, common }, edits, numbers);
	const first = samples[0];
	assert.equal(first.number, '240-26');
	assert.equal(samples[1].number, '');
	assert.equal(first.zakaz4ik, 'Иванов');
	assert.equal(first.obem, '120');
	// в выгрузке только явно отмеченные
	assert.equal(first.include, true);
	assert.equal(Object.values(first.counts).reduce((a, b) => a + b, 0), elements.length);
	assert.equal(samples[1].include, false);
});

test('toEdit хранит только отличия от маркировки и выданного номера', () => {
	const numbers = new Map([['1М23.11.2026 Семенов', '240-26']]);
	assert.deepEqual(toEdit({ mark: '1М23.11.2026 Семенов', number: '240-26', zakaz4ik: 'Семенов', dateOtb: '23.11.2026', obem: '', include: true }, numbers),
		{ mark: '1М23.11.2026 Семенов', selected: true, number: null, zakaz4ik: null, dateOtb: null, obem: null, comment: null, compareUpload: null, compareMark: null });
	assert.deepEqual(toEdit({ mark: '1М23.11.2026 Семенов', number: '239-26', obem: '90', include: false }, numbers),
		{ mark: '1М23.11.2026 Семенов', selected: false, number: '239-26', zakaz4ik: null, dateOtb: null, obem: '90', comment: null, compareUpload: null, compareMark: null });
	// сравнение хранится только целиком: номер загрузки и маркировка
	const none = new Map();
	assert.deepEqual(['5', 'M0'], Object.values(toEdit({ mark: 'M', compareUpload: '5', compareMark: 'M0' }, none)).slice(-2));
	for (const half of [{ compareUpload: '5' }, { compareMark: 'M0' }, { compareUpload: 'x', compareMark: 'M0' }]) {
		const e = toEdit({ mark: 'M', ...half }, none);
		assert.deepEqual([e.compareUpload, e.compareMark], [null, null], JSON.stringify(half));
	}
	assert.equal(toEdit({ mark: 'M', comment: 'Снизить калий' }, none).comment, 'Снизить калий');
});

test('разделы не считаются в итогах и идут в значения без статуса', async () => {
	const withSection = [{ name: 'Макро', kind: 'section' }, ...elements];
	const { samples } = buildSamples(await load(), { elements: withSection, common }, new Map(), new Map());
	assert.equal(Object.values(samples[0].counts).reduce((a, b) => a + b, 0), elements.length);
	const values = sampleValues(await load(), { elements: withSection, common }, 7);
	assert.deepEqual(values[0], { name: 'Макро', section: true });
	// перечень вне нормы совпадает с тем, что показывают «Значения» и PDF
	assert.deepEqual(samples[0].outside, values.filter((v) => v.status === 'high' || v.status === 'low')
		.map(({ name, display, unit, status }) => ({ name, display, unit, status })));
	assert.equal(values[1].cell, 'Results!E4');
	assert.equal(typeof values[1].value, 'number');
});

test('прошлое значение — по названию без тегов и регистра, иначе по ячейке', () => {
	const current = [{ name: 'Макро', section: true }, { name: 'Калий', cell: 'Results!L4' }, { name: 'PO<sub>4</sub>', cell: 'Results!BL3' }, { name: 'Новый', cell: 'Results!ZZ4' }];
	const previous = [{ name: 'калий ', cell: 'Results!M4', display: '400' }, { name: 'Фосфат', cell: 'Results!BL3', display: '0.1' }];
	assert.deepEqual(pairPrevious(current, previous).map((p) => p && p.display), [null, '400', '0.1', null]);
});

test('подписи столбцов и их сдвиг между загрузками', async () => {
	const workbook = await load();
	const labels = columnLabels(workbook, elements);
	assert.equal(labels['Results!E'], 'Na');
	assert.equal(labels['Results!BL'], 'фосфат');
	assert.equal(labels['Results!BN'], '');
	const after = { ...labels, 'Results!E': 'Mg', 'Results!BN': 'нитрат' };
	assert.deepEqual(labelChanges(labels, after, elements), [{ column: 'Results!E', name: 'Натрий', before: 'Na', after: 'Mg' }]);
});

// Маленькая книга под конкретный случай: строка 4 — шаблон, ниже пробы
const tinyBook = (fill) => {
	const workbook = new ExcelJS.Workbook();
	const sheet = workbook.addWorksheet('Results');
	sheet.getCell('A4').value = 'шаблон';
	fill(sheet);
	return workbook;
};

test('shared formula считается по своей переведённой формуле', () => {
	const workbook = tinyBook((sheet) => {
		sheet.getCell('E4').value = 1;
		sheet.getCell('F4').value = 2;
		sheet.getCell('BI3').value = { formula: 'E4*2', shareType: 'shared', ref: 'BI3:BJ3', result: 2 };
		sheet.getCell('BJ3').value = { sharedFormula: 'BI3', result: 4 };
		sheet.getCell('A7').value = 'проба';
		sheet.getCell('E7').value = 5;
		sheet.getCell('F7').value = 10;
	});
	const read = cellReader(workbook, common, 7);
	assert.equal(read('Results', 'BI', '3'), 10);
	assert.equal(read('Results', 'BJ', '3'), 20);
	assert.equal(cellReader(workbook, common, 4)('Results', 'BJ', '3'), 4);
});

test('цикл формул — нет данных, а не зависание', () => {
	const workbook = tinyBook((sheet) => {
		sheet.getCell('BK3').value = { formula: 'BM1+E4', result: 0 };
		sheet.getCell('BM1').value = { formula: 'BK3', result: 0 };
		sheet.getCell('A7').value = 'проба';
	});
	assert.equal(cellReader(workbook, common, 7)('Results', 'BK', '3'), null);
});

test('огромный диапазон в формуле — нет данных, пустые ячейки не создаются', () => {
	const workbook = tinyBook((sheet) => {
		sheet.getCell('BK3').value = { formula: 'SUM(E1:E1048576)+E4', result: 0 };
		sheet.getCell('BL3').value = { formula: 'SUM(Z1:Z5000)+E4', result: 0 };
		sheet.getCell('A7').value = 'проба';
		sheet.getCell('E7').value = 5;
	});
	const sheet = workbook.getWorksheet('Results');
	const rowsBefore = sheet.rowCount;
	const read = cellReader(workbook, common, 7);
	assert.equal(read('Results', 'BK', '3'), null);
	assert.equal(read('Results', 'BL', '3'), 5);
	assert.equal(sheet.rowCount, rowsBefore, 'чтение пустых ячеек не добавляет строки');
});

test('бюджет чтений: цепочка формул по большим диапазонам останавливается, IFERROR это не прячет', () => {
	const workbook = tinyBook((sheet) => {
		for (let k = 1; k <= 10; k++) sheet.getCell('C' + k).value = { formula: `SUM(D1:D9000)+C${k + 1}`, result: 0 };
		sheet.getCell('BK3').value = { formula: 'IFERROR(C1, 0)', result: 0 };
		sheet.getCell('A7').value = 'проба';
		sheet.getCell('E7').value = 5;
	});
	const started = Date.now();
	const read = cellReader(workbook, common, 7);
	assert.equal(read('Results', 'BK', '3'), null);
	assert.equal(read('Results', 'E', '4'), 5, 'обычные ячейки читаются и после исчерпания бюджета');
	assert.ok(Date.now() - started < 2000);
});

test('бюджет действует и внутри одной формулы с множеством диапазонов', () => {
	const ranges = Array(30).fill('D1:J1400').join(',');
	const workbook = tinyBook((sheet) => {
		for (let r = 1; r <= 1400; r++) for (const c of 'DEFGHIJ') sheet.getCell(c + r).value = 1;
		sheet.getCell('BK3').value = { formula: `IFERROR(SUM(${ranges}), 0)`, result: 0 };
		sheet.getCell('BL3').value = { formula: `MAX(${ranges.split(',').slice(0, 5).join(',')})`, result: 0 };
		sheet.getCell('A1500').value = 'проба';
	});
	const started = Date.now();
	const read = cellReader(workbook, common, 1500);
	assert.equal(read('Results', 'BK', '3'), null, '30 × 9800 чтений больше бюджета');
	assert.equal(cellReader(workbook, common, 1500)('Results', 'BL', '3'), 1, '5 × 9800 укладывается, MAX без spread');
	assert.ok(Date.now() - started < 3000, `${Date.now() - started} мс`);
});

test('ошибка и цикл считаются один раз, а не экспоненциально', () => {
	const workbook = tinyBook((sheet) => {
		for (let k = 1; k < 40; k++) sheet.getCell('C' + k).value = { formula: `IFERROR(C${k + 1}+C${k + 1}, C${k + 1}*2)`, result: 0 };
		sheet.getCell('C40').value = { formula: '1/0', result: 0 };
		sheet.getCell('D1').value = { formula: 'D2+D2', result: 0 };
		sheet.getCell('D2').value = { formula: 'D1+1', result: 0 };
		sheet.getCell('A7').value = 'проба';
	});
	const started = Date.now();
	const read = cellReader(workbook, common, 7);
	assert.equal(read('Results', 'C', '1'), null);
	assert.equal(read('Results', 'D', '1'), null);
	assert.ok(Date.now() - started < 1000, `${Date.now() - started} мс`);
});

test('маркировка-дата и строка-шаблон с пробелами', () => {
	const workbook = tinyBook((sheet) => {
		sheet.getCell('A7').value = new Date(Date.UTC(2026, 10, 23));
		sheet.getCell('A9').value = '   ';
		sheet.getCell('A10').value = 123;
	});
	const { samples } = findSamples(workbook, { ...common, markRow: ' 4 ' });
	assert.deepEqual(samples.map((s) => [s.row, s.mark]), [[7, '23.11.2026'], [10, '123']]);
});

test('дубли маркировки делят правки', () => {
	const workbook = tinyBook((sheet) => {
		sheet.getCell('A7').value = '1М1.12.2026 Иванов';
		sheet.getCell('A8').value = '1М1.12.2026 Иванов';
	});
	const edits = new Map([['1М1.12.2026 Иванов', { number: null, zakaz4ik: null, dateOtb: null, obem: '50', selected: false }]]);
	const { samples } = buildSamples(workbook, { elements: [], common }, edits, new Map());
	assert.deepEqual(samples.map((s) => [s.row, s.obem, s.dateOtb]), [[7, '50', '01.12.2026'], [8, '50', '01.12.2026']]);
});

test('удалённая проба: только строка с той же маркировкой', () => {
	const workbook = tinyBook((sheet) => {
		sheet.getCell('A7').value = '1М1.12.2026 Иванов';
		sheet.getCell('A8').value = '1М1.12.2026 Иванов';
		sheet.getCell('A9').value = '1М2.12.2026 Петров';
	});
	const deleted = new Map([[8, '1М1.12.2026 Иванов'], [9, 'другая маркировка']]);
	const { samples } = buildSamples(workbook, { elements: [], common }, new Map(), new Map(), deleted);
	assert.deepEqual(samples.map((s) => [s.row, s.deleted]), [[7, false], [8, true], [9, false]]);
	assert.equal(buildSamples(workbook, { elements: [], common }, new Map(), new Map()).samples[1].deleted, false);
});

test('PDF пробы собирается', async () => {
	const workbook = await load();
	const [sample] = buildSamples(workbook, { elements, common }, new Map(), new Map()).samples;
	const pdf = await renderReport({ arrDia: elements, ...sampleReport(workbook, { common }, sample) });
	assert.equal(pdf.subarray(0, 5).toString(), '%PDF-');
});
