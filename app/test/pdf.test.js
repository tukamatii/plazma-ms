const test = require('node:test');
const assert = require('node:assert/strict');
const { renderReport, renderReports, layoutReport, deviations, change, headerLines, plainText, DEFAULT_HEADER } = require('../lib/pdf');
const { computeDia } = require('../lib/report');
const elements = require('../defaults/dia.json');

const rep = (n) => ({ number: `${n}М23.11.2026`, date: '01.12.2026', zakaz4ik: 'Клиент', obem: '100', dateOtb: '23.11.2026', dataAnalize: '', mark: `${n}М23.11.2026 Клиент`, pribor: 'ICP' });
const read = () => 11;
const pages = (pdf) => (pdf.toString('latin1').match(/\/Type \/Page\b/g) || []).length;
const info = (pdf) => pdf.toString('latin1');

test('один отчёт: PDF, A4, страниц по длине списка элементов', async () => {
	const pdf = await renderReport({ arrDia: elements, rep: rep(1), read });
	assert.equal(pdf.subarray(0, 5).toString(), '%PDF-');
	assert.match(info(pdf), /\/MediaBox \[0 0 595\.28 841\.89\]/);
	assert.ok(pages(pdf) >= 2, 'шестьдесят элементов не помещаются на одну страницу');
});

test('несколько отчётов: каждый с новой страницы', async () => {
	const one = pages(await renderReport({ arrDia: elements, rep: rep(1), read }));
	const three = await renderReports({ arrDia: elements, reports: [1, 2, 3].map((n) => ({ rep: rep(n), read })), title: 'Отчеты' });
	assert.equal(pages(three), one * 3);
});

test('короткий список — по странице на отчёт', async () => {
	const pdf = await renderReports({ arrDia: elements.slice(0, 3), reports: [1, 2].map((n) => ({ rep: rep(n), read })), title: 'x' });
	assert.equal(pages(pdf), 2);
});

// Title — отдельный объект; PDFKit пишет не-ASCII строки как <FEFF…> в UTF-16BE
const titleOf = (pdf) => {
	const ref = /\/Title (\d+) 0 R/.exec(info(pdf))[1];
	const body = new RegExp(`\\n${ref} 0 obj\\n([\\s\\S]*?)\\nendobj`).exec(info(pdf))[1].trim();
	const hex = /^<([0-9a-f]+)>$/i.exec(body);
	const bytes = hex ? Buffer.from(hex[1], 'hex') : Buffer.from(body.slice(1, -1).replace(/\\([()\\])/g, '$1'), 'latin1');
	return bytes[0] === 0xfe && bytes[1] === 0xff ? Buffer.from(bytes.subarray(2)).swap16().toString('utf16le') : bytes.toString('latin1');
};

test('заголовок документа — номер отчёта или переданный title', async () => {
	const one = await renderReport({ arrDia: [], rep: rep(7), read });
	assert.equal(titleOf(one), 'Отчет № 7М23.11.2026');
	assert.equal(pages(one), 1);
	const many = await renderReports({ arrDia: [], reports: [{ rep: rep(1), read }], title: 'Отчеты Ноябрь' });
	assert.equal(titleOf(many), 'Отчеты Ноябрь');
});

test('формулы в названиях и статусы без данных не ломают вёрстку', async () => {
	const arrDia = [
		{ ...elements[0], name: 'SO<sub>4</sub><sup>2-</sup> очень длинное название элемента, которое не влезает в столбец' },
		{ ...elements[0], min: 'x' },
	];
	const values = [11, null, '< 0.1', 1e9];
	let i = 0;
	const pdf = await renderReport({ arrDia, rep: rep(1), read: () => values[i++ % values.length] });
	assert.equal(pdf.subarray(0, 5).toString(), '%PDF-');
	assert.equal(pages(pdf), 1);
});

test('отступ из старых порогов не даёт пустого места после строки', () => {
	const pages = layoutReport([{ ...elements[0], margin: '300' }, elements[1]], { rep: rep(1), read });
	const rows = pages.flat().filter((b) => b.kind === 'row');
	assert.equal(rows[1].y - rows[0].y, rows[0].h);
});

const BOTTOM = 841.89 - 20 - 18;
const fits = (pages) => pages.every((p) => p.every((b) => b.y + b.h <= BOTTOM + 0.01));

test('раскладка: шапка, итог, «океан», строки; ничего не заходит на колонтитул', () => {
	const pages = layoutReport(elements, { rep: rep(1), read });
	assert.deepEqual(pages[0].slice(0, 4).map((b) => b.kind), ['header', 'summary', 'ocean', 'row']);
	assert.equal(pages.flat().filter((b) => b.kind === 'row').length, elements.length);
	assert.ok(fits(pages));
});

test('раскладка: заключение после итога, раздел не остаётся внизу страницы без строки', () => {
	const arrDia = [];
	elements.forEach((d, i) => arrDia.push(...(i % 6 === 0 ? [{ name: `Раздел ${i}`, kind: 'section' }] : []), d));
	const pages = layoutReport(arrDia, { rep: { ...rep(1), comment: 'Снизить дозировку калия.\nПовторить через месяц.' }, read });
	assert.deepEqual(pages[0].slice(0, 3).map((b) => b.kind), ['header', 'summary', 'comment']);
	for (const p of pages) assert.notEqual(p.at(-1).kind, 'section');
	assert.ok(fits(pages));
});

test('раскладка: таблица сравнения переносится с повтором шапки', () => {
	const previous = { dateOtb: '20.10.2026', number: '5М20.10.2026', values: elements.map((d) => ({ name: d.name, cell: `${d.page}!${d.col}${d.row}`, status: 'ok', display: '10', value: 10 })) };
	const pages = layoutReport(elements, { rep: rep(1), read, previous });
	const kinds = pages.flat().map((b) => b.kind);
	assert.equal(kinds.filter((k) => k === 'compare-row').length, elements.length);
	assert.equal(kinds.filter((k) => k === 'compare-title').length, 1);
	// строки в рамке как у основной таблицы: выше прежних 15 pt, чтобы влезла плашка значения
	assert.ok(pages.flat().filter((b) => b.kind === 'compare-row').every((b) => b.h === 22));
	for (const p of pages.filter((p) => p[0].kind.startsWith('compare-'))) assert.equal(p[0].kind, 'compare-head');
	assert.ok(fits(pages));
	assert.ok(kinds.indexOf('compare-title') > kinds.lastIndexOf('row'));
});

test('итог: повышено и понижено по статусам шкалы, формулы символами', () => {
	const arrDia = [
		{ ...elements[0], name: 'Калий', min: '1', max: '5', unit: 'мг/л', factor: '1' },
		{ ...elements[0], name: 'SO<sub>4</sub><sup>2-</sup>', min: '20', max: '30', unit: 'мг/л', factor: '1' },
		{ ...elements[0], name: 'Бор', min: '1', max: '50', unit: 'мг/л', factor: '1' },
		{ name: 'Раздел', kind: 'section' },
	];
	const results = arrDia.map((d) => (d.kind ? null : computeDia(d, () => 11)));
	assert.deepEqual(deviations(arrDia, results), ['Повышенное содержание: Калий 11 мг/л.', 'Пониженное содержание: SO₄²⁻ 11 мг/л.']);
	assert.deepEqual(deviations(arrDia.slice(2), results.slice(2)), ['Все измеренные показатели в пределах рекомендуемого диапазона.']);
	assert.equal(plainText('NH<sub>4</sub><sup>+</sup> (аммоний)'), 'NH₄⁺ (аммоний)');
});

test('изменение к прошлому анализу', () => {
	assert.equal(change({ value: 10 }, { value: 12 }), '↑ 20 %');
	assert.equal(change({ value: 10 }, { value: 5 }), '↓ 50 %');
	assert.equal(change({ value: 10 }, { value: 10 }), '=');
	assert.equal(change({ value: 1000 }, { value: 1001 }), '≈');
	assert.equal(change({ value: 0 }, { value: 1 }), '↑');
	assert.equal(change(null, { value: 1 }), '—');
	assert.equal(change({ value: null }, { value: 1 }), '—');
});

test('шапка: до 4 строк, пустые пропускаются, пусто — стандартная', () => {
	assert.deepEqual(headerLines(''), DEFAULT_HEADER);
	assert.deepEqual(headerLines(undefined), DEFAULT_HEADER);
	assert.deepEqual(headerLines(' ООО «Плазма-МС»\r\n\n тел. 123 \n3\n4\n5'), ['ООО «Плазма-МС»', 'тел. 123', '3', '4']);
});

test('PDF со своей шапкой, заключением, разделами и сравнением собирается', async () => {
	const previous = { dateOtb: '20.10.2026', number: '5', values: [{ name: elements[0].name, cell: 'x', status: 'high', display: '99', value: 99 }] };
	const arrDia = [{ name: 'Макроэлементы', kind: 'section' }, ...elements];
	const long = 'Очень длинная строка реквизитов, которая не помещается в ширину листа и должна быть обрезана. '.repeat(3);
	const pdf = await renderReport({ arrDia, rep: { ...rep(1), header: long, title: long, comment: 'x'.repeat(2000) }, read, previous });
	assert.equal(pdf.subarray(0, 5).toString(), '%PDF-');
	assert.equal(pages(pdf), layoutReport(arrDia, { rep: { ...rep(1), comment: 'x'.repeat(2000) }, read, previous }).length);
});

test('необязательный элемент без данных не печатается, обычный — «нет данных»', () => {
	const arrDia = [
		{ ...elements[0], name: 'Нитрат', optional: '1' },
		{ ...elements[0], name: 'Натрий' },
		{ ...elements[0], name: 'Аммоний', optional: '1' },
	];
	const values = { Нитрат: null, Натрий: null, Аммоний: 0.05 };
	const rows = (read) => layoutReport(arrDia, { rep: rep(1), read }).flat().filter((b) => b.kind === 'row').length;
	let i = 0;
	const names = arrDia.map((d) => d.name);
	assert.equal(rows(() => values[names[i++ % 3]]), 2);
	assert.equal(rows(() => null), 1);
});
