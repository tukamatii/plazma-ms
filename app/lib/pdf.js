// PDF отчёта на PDFKit. Геометрия строк повторяет старый HTML-шаблон (1px шаблона = 1pt).

const PDFDocument = require('pdfkit');
const path = require('path');
const fs = require('fs');
const { SCALE, computeDia, num } = require('./report');

const root = path.join(__dirname, '..');
const asset = (...p) => fs.readFileSync(path.join(root, ...p));
// Пути, а не буферы: PDFKit кэширует картинку по пути, и 60 строк ссылаются на один объект в PDF
const img = (name) => path.join(root, 'img', name);
const IMG = {
	logo: img('logo.png'),
	scaleLeft: img('scale_left.png'),
	scaleRight: img('scale_right.png'),
	scaleCenter: img('scale_center.png'),
	greenCircle: img('green_circle.png'),
	yellowCircle: img('yellow_circle.png'),
	emptyCircle: img('empty_circle.png'),
	greenButton: img('green_button.png'),
	yellowButton: img('yellow_buton.png'),
};
const FONT = {
	regular: asset('fonts', 'FiraSans-Regular.ttf'),
	medium: asset('fonts', 'FiraSans-Medium.ttf'),
	bold: asset('fonts', 'FiraSans-Bold.ttf'),
};

const COLOR = { error: '#b3261e', text: '#3e3e3e', border: '#dadada', bar: '#252830', amber: '#ffb800', value: '#1f3fd1', white: '#ffffff' };
const MARGIN = 20;
const ROW_H = 52;
const CAP_W = 15 * 28 / 53;
const CIRCLE = 20;
const BUTTON_W = 23 * 600 / 85;

// Название элемента может содержать <sub>/<sup> (формулы вроде SO<sub>4</sub><sup>2-</sup>)
const richSegments = (name) => {
	const out = [];
	const re = /<(sub|sup)>(.*?)<\/\1>/gi;
	let last = 0, m;
	const s = String(name ?? '');
	while ((m = re.exec(s))) {
		if (m.index > last) out.push({ text: s.slice(last, m.index), kind: 'normal' });
		out.push({ text: m[2], kind: m[1].toLowerCase() });
		last = re.lastIndex;
	}
	if (last < s.length) out.push({ text: s.slice(last), kind: 'normal' });
	return out.map((seg) => ({ ...seg, text: seg.text.replace(/<[^>]*>/g, '') }));
};

// Длинное название сначала уменьшаем до 8 pt, потом обрезаем с «…» по ширине столбца
const drawRich = (doc, name, centerX, y, size, maxWidth) => {
	const measure = (segs) => segs.reduce((w, seg) => w + doc.font('regular').fontSize(seg.size).widthOfString(seg.text), 0);
	const sized = (sz) => richSegments(name).map((seg) => ({ ...seg, size: seg.kind === 'normal' ? sz : sz * 0.7 }));
	let segs = sized(size);
	if (measure(segs) > maxWidth) segs = sized((size = 8));
	while (measure(segs) > maxWidth && segs.length) {
		const last = segs[segs.length - 1];
		last.text = last.text.replace(/…$/, '').slice(0, -1);
		if (!last.text) segs.pop();
		else last.text += '…';
	}
	const width = measure(segs);
	let x = centerX - width / 2;
	for (const seg of segs) {
		const dy = seg.kind === 'sub' ? size * 0.35 : seg.kind === 'sup' ? -size * 0.15 : 0;
		doc.font('regular').fontSize(seg.size).fillColor(COLOR.text).text(seg.text, x, y + dy, { lineBreak: false });
		x += doc.widthOfString(seg.text);
	}
};

const centered = (doc, text, centerX, y, opts = {}) => {
	const { font = 'regular', size = 10, color = COLOR.text } = opts;
	doc.font(font).fontSize(size).fillColor(color);
	const w = doc.widthOfString(String(text));
	doc.text(String(text), centerX - w / 2, y, { lineBreak: false });
};

const fit = (doc, text, maxWidth) => {
	// 150 символов заведомо шире любой ячейки; дальше подрезаем по одному
	let s = String(text ?? '').slice(0, 150);
	if (doc.widthOfString(s) <= maxWidth) return s;
	while (s.length && doc.widthOfString(s + '…') > maxWidth) s = s.slice(0, -1);
	return s + '…';
};

const fitAt = (doc, text, size, maxWidth, font = 'regular') => fit(doc.font(font).fontSize(size), text, maxWidth);

const drawHeader = (doc, rep, x0, y0, width) => {
	doc.image(IMG.logo, x0, y0, { width: 50, height: 67 });
	doc.font('regular').fontSize(12).fillColor(COLOR.text);
	['ООО «Плазма-МС»', 'Масс-спектрометрия с индивидуально-связанной плазмой', 'Химическая лаборатория ПЛАЗМА-МС', 'plasma.ms@yandex.ru']
		.forEach((line, i) => doc.text(line, x0 + 62, y0 + 6 + i * 14, { lineBreak: false }));

	let y = y0 + 72;
	// графитовая плашка с янтарной линией — цвета сайта «Марисоль»
	doc.rect(x0, y, width, 30).fill(COLOR.bar);
	doc.rect(x0, y + 30, width, 3).fill(COLOR.amber);
	centered(doc, 'Результаты анализа воды морского аквариума', x0 + width / 2, y + 8, { font: 'bold', size: 14, color: COLOR.white });
	y += 33;

	const rows = [
		['Отчет №:', rep.number, 'Дата отбора:', rep.dateOtb],
		['Дата:', rep.date, 'Дата анализа:', rep.dataAnalize],
		['Заказчик:', rep.zakaz4ik, 'Маркировка:', rep.mark],
		['Объем аквариума, л:', rep.obem, 'Прибор:', rep.pribor],
	];
	const rowH = 16, half = width / 2;
	doc.lineWidth(1).strokeColor(COLOR.border);
	doc.rect(x0, y, width, rowH * rows.length).stroke();
	doc.moveTo(x0 + half, y).lineTo(x0 + half, y + rowH * rows.length).stroke();
	rows.forEach((r, i) => {
		const ry = y + i * rowH;
		if (i) doc.moveTo(x0, ry).lineTo(x0 + width, ry).stroke();
		[[r[0], r[1], x0], [r[2], r[3], x0 + half]].forEach(([label, value, cx]) => {
			doc.font('regular').fontSize(10).fillColor(COLOR.text).text(label, cx + 10, ry + 3, { lineBreak: false });
			const labelW = doc.widthOfString(label);
			doc.font('bold').fontSize(10);
			const v = fit(doc, value, half - labelW - 25);
			doc.text(v, cx + half - 5 - doc.widthOfString(v), ry + 3, { lineBreak: false });
		});
	});
	y += rowH * rows.length + 12;

	centered(doc, 'океан', x0 + width * 0.95, y, { size: 10 });
	return y + 20;
};

const drawRow = (doc, dia, calc, x0, y, width) => {
	const c1 = width * 0.55, c2 = width * 0.35, c3 = width - c1 - c2;
	doc.lineWidth(1).strokeColor(COLOR.border);
	doc.rect(x0, y, width, ROW_H).stroke();
	doc.moveTo(x0 + c1, y).lineTo(x0 + c1, y + ROW_H).stroke();
	doc.moveTo(x0 + c1 + c2, y).lineTo(x0 + c1 + c2, y + ROW_H).stroke();

	drawRich(doc, dia.name, x0 + c1 / 2, y + 3, 10, c1 - 10);

	const col2 = x0 + c1;
	if (!calc.scale) {
		centered(doc, calc.display, col2 + 23 + BUTTON_W / 2, y + ROW_H / 2 - 6, { size: 10, color: calc.status === 'invalid' ? COLOR.error : COLOR.text });
	} else {
		// позиции шкалы считаются в единицах старого шаблона (0…283), здесь растягиваем их на ширину столбца
		const k = (c1 - 5 - 17 - CAP_W - 8) / SCALE;
		const s = Object.fromEntries(Object.entries(calc.scale).map(([key, v]) => [key, v * k]));
		const areaRight = x0 + c1 - 5, areaTop = y + 12;
		doc.image(IMG.scaleLeft, areaRight - (17 + s.leftScalePos) - CAP_W, areaTop + 3, { width: CAP_W, height: 15 });
		if (s.centerWidth > 0) doc.image(IMG.scaleCenter, areaRight - (17 + s.centerPos) - s.centerWidth, areaTop + 3, { width: s.centerWidth, height: 15 });
		doc.image(IMG.scaleRight, areaRight - (10 + s.rightScalePos) - CAP_W, areaTop + 3, { width: CAP_W, height: 15 });

		const circle = calc.status === 'below' ? IMG.emptyCircle : calc.status === 'ok' ? IMG.greenCircle : IMG.yellowCircle;
		doc.image(circle, areaRight - (s.circlePos + 7) - CIRCLE, areaTop + 1, { width: CIRCLE, height: CIRCLE });

		centered(doc, fitAt(doc, dia.min, 8, 60), areaRight - (s.leftScalePos + 17), areaTop + 19, { size: 8 });
		centered(doc, fitAt(doc, dia.max, 8, 60), areaRight - (17 + s.rightScalePos), areaTop + 19, { size: 8 });
		if (calc.status !== 'below') centered(doc, calc.display, areaRight - (s.circlePos + 17), areaTop + 27, { size: 8, color: COLOR.value });

		const button = calc.status === 'ok' || calc.status === 'below' ? IMG.greenButton : IMG.yellowButton;
		doc.image(button, col2 + 23, y + 6, { width: BUTTON_W, height: 23 });
		centered(doc, fitAt(doc, `${calc.display} ${dia.unit ?? ''}`.trim(), 10, BUTTON_W - 8, 'medium'), col2 + 23 + BUTTON_W / 2, y + 11.5, { font: 'medium', size: 10, color: COLOR.white });
		doc.font('regular').fontSize(8).fillColor(COLOR.text)
			.text(calc.statusText, col2 + 23, y + 32, { width: BUTTON_W, align: 'center', lineGap: -1 });
	}

	doc.font('regular').fontSize(10).fillColor(COLOR.text);
	const ocean = String(dia.ocean ?? '');
	const oceanH = Math.min(doc.heightOfString(ocean, { width: c3 - 6 }), ROW_H - 4);
	doc.text(ocean, x0 + c1 + c2 + 3, y + (ROW_H - oceanH) / 2, { width: c3 - 6, height: ROW_H - 4, align: 'center', ellipsis: true });
};

const drawReport = (doc, arrDia, { rep, read }) => {
	const x0 = MARGIN, width = doc.page.width - 2 * MARGIN, bottom = doc.page.height - MARGIN;
	let y = drawHeader(doc, rep, x0, MARGIN, width);
	for (const dia of arrDia) {
		if (y + ROW_H > bottom) {
			doc.addPage();
			y = MARGIN;
		}
		drawRow(doc, dia, computeDia(dia, read), x0, y, width);
		// отступ из настроек: 0…300 pt, отрицательный налезал бы на строки выше
		y += ROW_H + Math.min(Math.max(num(dia.margin), 0), 300);
	}
};

// arrDia — настройки элементов; reports — [{ rep: шапка пробы, read: читатель ячеек пробы }].
// Каждый отчёт с новой страницы; между отчётами отдаём цикл событий, чтобы /healthz отвечал
const renderReports = async ({ arrDia, reports, title }) => {
	const doc = new PDFDocument({
		size: 'A4',
		margin: MARGIN,
		autoFirstPage: false,
		info: { Title: title, Author: 'Химическая лаборатория ПЛАЗМА-МС' },
	});
	doc.registerFont('regular', FONT.regular);
	doc.registerFont('medium', FONT.medium);
	doc.registerFont('bold', FONT.bold);

	const chunks = [];
	const done = new Promise((resolve, reject) => {
		doc.on('data', (c) => chunks.push(c));
		doc.on('end', () => resolve(Buffer.concat(chunks)));
		doc.on('error', reject);
	});

	for (const report of reports) {
		doc.addPage();
		drawReport(doc, arrDia, report);
		await new Promise((r) => setImmediate(r));
	}
	doc.end();
	return done;
};

const renderReport = ({ arrDia, rep, read }) => renderReports({ arrDia, reports: [{ rep, read }], title: `Отчет № ${rep.number ?? ''}`.trim() });

module.exports = { renderReport, renderReports };
