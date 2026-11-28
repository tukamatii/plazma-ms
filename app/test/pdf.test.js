const test = require('node:test');
const assert = require('node:assert/strict');
const { renderReport, renderReports } = require('../lib/pdf');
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
		{ ...elements[0], margin: '-50' },
		{ ...elements[0], margin: '9999' },
	];
	const values = [11, null, '< 0.1', 1e9];
	let i = 0;
	const pdf = await renderReport({ arrDia, rep: rep(1), read: () => values[i++ % values.length] });
	assert.equal(pdf.subarray(0, 5).toString(), '%PDF-');
	assert.equal(pages(pdf), 1, 'отрицательный отступ не уводит строки вверх, огромный обрезается до 300 pt');
});
