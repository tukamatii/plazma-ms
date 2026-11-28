// PDF отчёта на PDFKit. Геометрия строк повторяет старый HTML-шаблон (1px шаблона = 1pt).

const PDFDocument = require('pdfkit');
const path = require('path');
const fs = require('fs');
const { SCALE, computeDia, isSection, hiddenWhenEmpty, num } = require('./report');
const { cellKey, pairPrevious } = require('./samples');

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

const COLOR = {
	error: '#b3261e', text: '#3e3e3e', muted: '#6b6e78', border: '#dadada', bar: '#252830', amber: '#ffb800',
	value: '#1f3fd1', white: '#ffffff', warn: '#b4440f', section: '#f1f2f5',
};
const MARGIN = 20;
const FOOTER_H = 18;
const HEADER_H = 181;
// Шапка по умолчанию: пустые поля в настройках печатают её, как до 2.2.0
const DEFAULT_HEADER = ['ООО «Плазма-МС»', 'Масс-спектрометрия с индивидуально-связанной плазмой', 'Химическая лаборатория ПЛАЗМА-МС', 'plasma.ms@yandex.ru'];
const DEFAULT_TITLE = 'Результаты анализа воды морского аквариума';
const HEADER_LINES = 4;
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

// Строки реквизитов: не больше четырёх, пустые пропускаются; всё пусто — шапка по умолчанию
const headerLines = (header) => {
	const lines = String(header ?? '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean).slice(0, HEADER_LINES);
	return lines.length ? lines : DEFAULT_HEADER;
};

// В сплошном тексте (итог, сравнение) формулы печатаются символами: SO₄²⁻
const SUB = { 0: '₀', 1: '₁', 2: '₂', 3: '₃', 4: '₄', 5: '₅', 6: '₆', 7: '₇', 8: '₈', 9: '₉', '+': '₊', '-': '₋' };
const SUP = { 0: '⁰', 1: '¹', 2: '²', 3: '³', 4: '⁴', 5: '⁵', 6: '⁶', 7: '⁷', 8: '⁸', 9: '⁹', '+': '⁺', '-': '⁻' };
const plainText = (name) => richSegments(name)
	.map((seg) => (seg.kind === 'normal' ? seg.text : [...seg.text].map((ch) => (seg.kind === 'sub' ? SUB : SUP)[ch] ?? ch).join('')))
	.join('');

const drawHeader = (doc, rep, x0, y0, width) => {
	doc.image(IMG.logo, x0, y0, { width: 50, height: 67 });
	doc.font('regular').fontSize(12).fillColor(COLOR.text);
	headerLines(rep.header).forEach((line, i) => doc.text(fit(doc, line, width - 62), x0 + 62, y0 + 6 + i * 14, { lineBreak: false }));

	let y = y0 + 72;
	// графитовая плашка с янтарной линией — цвета сайта «Марисоль»
	doc.rect(x0, y, width, 30).fill(COLOR.bar);
	doc.rect(x0, y + 30, width, 3).fill(COLOR.amber);
	centered(doc, fitAt(doc, String(rep.title ?? '').trim() || DEFAULT_TITLE, 14, width - 20, 'bold'), x0 + width / 2, y + 8, { font: 'bold', size: 14, color: COLOR.white });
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
	return y + rowH * rows.length + 12;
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

// A4 в pt: раскладка считается до первой страницы, когда doc.page ещё нет
const PAGE = { width: 595.28, height: 841.89 };
const LEGEND = 'Шкала — рекомендуемый диапазон (мин — макс). Зелёный — в диапазоне, жёлтый — вне его, '
	+ 'пустой кружок — менее предела определения методики. «Океан» — содержание в природной морской воде.';

// Итог пробы для начала отчёта: отклонения по тем же статусам, что на шкалах
const deviations = (arrDia, results) => {
	const list = (status) => arrDia
		.map((dia, i) => ({ dia, calc: results[i] }))
		.filter(({ calc }) => calc && calc.status === status)
		.map(({ dia, calc }) => `${plainText(dia.name)} ${calc.display} ${dia.unit ?? ''}`.trim());
	const high = list('high'), low = list('low');
	const lines = [];
	if (high.length) lines.push('Повышенное содержание: ' + high.join('; ') + '.');
	if (low.length) lines.push('Пониженное содержание: ' + low.join('; ') + '.');
	if (!lines.length) lines.push('Все измеренные показатели в пределах рекомендуемого диапазона.');
	return lines;
};

// «↑ 12 %» — изменение к прошлому анализу, если оба значения числа
const change = (prev, cur) => {
	if (!prev || prev.value == null || cur.value == null) return '—';
	const diff = cur.value - prev.value;
	if (diff === 0) return '=';
	const arrow = diff > 0 ? '↑' : '↓';
	if (prev.value === 0) return arrow;
	const pct = Math.round(Math.abs(diff / prev.value) * 100);
	return pct ? `${arrow} ${pct} %` : '≈';
};

// Блоки отчёта по порядку. h — высота, gap — пустое место после, keep — не отрывать от следующего,
// continued — строка таблицы: на новой странице перед ней повторяется шапка таблицы
const reportBlocks = (doc, arrDia, { rep, read, previous }, x0, width) => {
	const results = arrDia.map((dia) => (isSection(dia) ? null : computeDia(dia, read)));
	const blocks = [{ kind: 'header', h: HEADER_H, draw: (y) => drawHeader(doc, rep, x0, y, width) }];

	const textBox = (kind, title, paragraphs, { legend = false } = {}) => {
		const inner = width - 20;
		let h = 8 + 16;
		for (const p of paragraphs) h += doc.font('regular').fontSize(10).heightOfString(p, { width: inner }) + 3;
		if (legend) h += doc.font('regular').fontSize(8).heightOfString(LEGEND, { width: inner }) + 4;
		// блок длиннее страницы обрезается с «…», иначе раскладка не закончится
		h = Math.min(h + 6, PAGE.height - 2 * MARGIN - FOOTER_H - 40);
		blocks.push({
			kind, h, gap: 10,
			draw: (y) => {
				doc.lineWidth(1).strokeColor(COLOR.border).rect(x0, y, width, h).stroke();
				doc.rect(x0, y, 3, h).fill(COLOR.amber);
				doc.font('bold').fontSize(11).fillColor(COLOR.text).text(title, x0 + 10, y + 8, { lineBreak: false });
				let ty = y + 8 + 16;
				for (const p of paragraphs) {
					if (ty >= y + h - 10) break;
					doc.font('regular').fontSize(10).fillColor(COLOR.text).text(p, x0 + 10, ty, { width: inner, height: y + h - ty - 4, ellipsis: true });
					ty += doc.heightOfString(p, { width: inner }) + 3;
				}
				if (legend && ty < y + h - 8) doc.font('regular').fontSize(8).fillColor(COLOR.muted).text(LEGEND, x0 + 10, ty + 1, { width: inner });
			},
		});
	};
	textBox('summary', 'Итог', deviations(arrDia, results), { legend: true });
	const comment = String(rep.comment ?? '').trim();
	if (comment) textBox('comment', 'Заключение лаборатории', comment.split(/\r?\n/).filter((l) => l.trim()));

	if (arrDia.length) blocks.push({ kind: 'ocean', h: 20, keep: true, draw: (y) => centered(doc, 'океан', x0 + width * 0.95, y, { size: 10 }) });
	arrDia.forEach((dia, i) => {
		if (isSection(dia)) {
			blocks.push({
				kind: 'section', h: 24, gap: 4, keep: true,
				draw: (y) => {
					doc.rect(x0, y, width, 24).fill(COLOR.section);
					doc.rect(x0, y, 3, 24).fill(COLOR.amber);
					doc.font('bold').fontSize(11).fillColor(COLOR.text).text(fitAt(doc, plainText(dia.name), 11, width - 20, 'bold'), x0 + 10, y + 6, { lineBreak: false });
				},
			});
			return;
		}
		if (hiddenWhenEmpty(dia, results[i])) return;
		// отступ из настроек: 0…300 pt, отрицательный налезал бы на строки выше
		blocks.push({ kind: 'row', h: ROW_H, gap: Math.min(Math.max(num(dia.margin), 0), 300), draw: (y) => drawRow(doc, dia, results[i], x0, y, width) });
	});

	if (previous && previous.values) blocks.push(...comparisonBlocks(doc, arrDia, results, previous, x0, width));
	return blocks;
};

// Таблица «было — стало» к выбранному специалистом прошлому анализу; строки, где данных нет ни там ни там, не печатаются
const comparisonBlocks = (doc, arrDia, results, previous, x0, width) => {
	const current = arrDia.map((dia, i) => (isSection(dia) ? { name: dia.name, section: true } : { name: dia.name, cell: cellKey(dia), ...results[i] }));
	const pairs = pairPrevious(current, previous.values);
	const measured = (v) => v && v.status !== 'nodata' && v.status !== 'invalid';
	const rows = arrDia.map((dia, i) => ({ dia, cur: current[i], prev: pairs[i] })).filter(({ cur, prev }) => !cur.section && (measured(cur) || measured(prev)));
	if (!rows.length) return [];

	// в стиле основной таблицы: рамка, разделители столбцов, значения на тех же плашках, что у шкал
	const ROW = 22;
	const cols = [0.36, 0.19, 0.19, 0.12, 0.14].map((k) => k * width);
	const at = (n) => x0 + cols.slice(0, n).reduce((a, b) => a + b, 0);
	const frame = (y) => {
		doc.lineWidth(1).strokeColor(COLOR.border).rect(x0, y, width, ROW).stroke();
		for (let n = 1; n < cols.length; n++) doc.moveTo(at(n), y).lineTo(at(n), y + ROW).stroke();
	};
	const left = (y, n, text, { font = 'regular', size = 10, color = COLOR.text } = {}) =>
		doc.font(font).fontSize(size).fillColor(color).text(fitAt(doc, text, size, cols[n] - 12, font), at(n) + 6, y + (ROW - size) / 2 - 1, { lineBreak: false });
	const middle = (y, n, text, opts = {}) => centered(doc, fitAt(doc, text, opts.size ?? 10, cols[n] - 8, opts.font), at(n) + cols[n] / 2, y + (ROW - (opts.size ?? 10)) / 2 - 1, opts);
	// зелёная — в норме или ниже предела определения, жёлтая — вне нормы, как плашки основной таблицы
	const value = (y, n, v) => {
		if (!v || v.status === 'invalid') return middle(y, n, '—', { color: COLOR.muted });
		if (v.status === 'nodata') return middle(y, n, 'нет данных', { size: 9, color: COLOR.muted });
		const w = cols[n] - 10;
		doc.image(v.status === 'ok' || v.status === 'below' ? IMG.greenButton : IMG.yellowButton, at(n) + 5, y + 3, { width: w, height: ROW - 6 });
		middle(y, n, v.display, { font: 'medium', color: COLOR.white });
	};
	const date = previous.dateOtb || '—';

	const head = {
		kind: 'compare-head', h: ROW, keep: true,
		draw: (y) => {
			doc.rect(x0, y, width, ROW).fill(COLOR.section);
			frame(y);
			left(y, 0, 'Показатель', { font: 'medium', size: 9 });
			[`Ранее (${date})`, 'Сейчас', 'Ед. изм.', 'Изменение'].forEach((t, i) => middle(y, i + 1, t, { font: 'medium', size: 9 }));
		},
	};
	return [
		{
			kind: 'compare-title', h: 46, keep: true,
			draw: (y) => {
				const top = y + 4;
				doc.rect(x0, top, width, 24).fill(COLOR.section);
				doc.rect(x0, top, 3, 24).fill(COLOR.amber);
				doc.font('bold').fontSize(11).fillColor(COLOR.text).text('Сравнение с прошлым анализом', x0 + 10, top + 6, { lineBreak: false });
				doc.font('regular').fontSize(9).fillColor(COLOR.muted)
					.text(fit(doc, `Проба от ${date}, отчёт № ${previous.number || '—'}`, width - 10), x0 + 10, top + 29, { lineBreak: false });
			},
		},
		head,
		...rows.map(({ dia, cur, prev }) => ({
			kind: 'compare-row', h: ROW, continued: head,
			draw: (y) => {
				frame(y);
				left(y, 0, plainText(dia.name));
				value(y, 1, prev);
				value(y, 2, cur);
				middle(y, 3, dia.unit ?? '');
				middle(y, 4, change(prev, cur), { font: 'medium' });
			},
		})),
	];
};

// Раскладка по страницам: блок, не влезающий до колонтитула, уходит на новую страницу вместе с теми,
// от кого его нельзя отрывать; строка таблицы на новой странице получает шапку таблицы
const paginate = (blocks) => {
	const top = MARGIN, bottom = PAGE.height - MARGIN - FOOTER_H;
	const pages = [[]];
	let y = top;
	blocks.forEach((block, i) => {
		let need = block.h;
		for (let j = i; blocks[j].keep && blocks[j + 1]; j++) need += blocks[j + 1].h;
		if (y + need > bottom && y > top) {
			pages.push([]);
			y = top;
			if (block.continued) {
				pages.at(-1).push({ block: block.continued, y });
				y += block.continued.h;
			}
		}
		pages.at(-1).push({ block, y });
		y += block.h + (block.gap || 0);
	});
	return pages;
};

// «Отчет № … · маркировка» слева, «стр. N из M» справа: выпавший из пачки лист видно, чей он
const drawFooter = (doc, rep, n, total, x0, width) => {
	const y = PAGE.height - MARGIN - 9;
	const pageText = `стр. ${n} из ${total}`;
	doc.font('regular').fontSize(8).fillColor(COLOR.muted);
	const pageW = doc.widthOfString(pageText);
	const left = [`Отчет № ${rep.number ?? ''}`.trim(), rep.mark].filter(Boolean).join(' · ');
	doc.text(fit(doc, left, width - pageW - 20), x0, y, { lineBreak: false });
	doc.text(pageText, x0 + width - pageW, y, { lineBreak: false });
};

// Отчёт пробы: сначала раскладка, чтобы колонтитул знал число страниц, потом рисование
const drawReport = (doc, arrDia, report) => {
	const x0 = MARGIN, width = PAGE.width - 2 * MARGIN;
	const pages = paginate(reportBlocks(doc, arrDia, report, x0, width));
	pages.forEach((items, n) => {
		doc.addPage();
		for (const { block, y } of items) block.draw(y);
		drawFooter(doc, report.rep, n + 1, pages.length, x0, width);
	});
	return pages.length;
};

// arrDia — настройки элементов; reports — [{ rep: шапка пробы, read: читатель ячеек пробы,
// previous: прошлый анализ для сравнения { dateOtb, number, values } или null }].
// Каждый отчёт с новой страницы; между отчётами отдаём цикл событий, чтобы /healthz отвечал
const newDoc = (title) => {
	const doc = new PDFDocument({
		size: 'A4',
		margin: MARGIN,
		autoFirstPage: false,
		info: { Title: title, Author: 'Химическая лаборатория ПЛАЗМА-МС' },
	});
	doc.registerFont('regular', FONT.regular);
	doc.registerFont('medium', FONT.medium);
	doc.registerFont('bold', FONT.bold);
	return doc;
};

// Раскладка без рисования — для тестов: [[{ kind, y, h }]] по страницам
const layoutReport = (arrDia, report) => {
	const x0 = MARGIN, width = PAGE.width - 2 * MARGIN;
	return paginate(reportBlocks(newDoc(''), arrDia, report, x0, width))
		.map((items) => items.map(({ block, y }) => ({ kind: block.kind, y, h: block.h })));
};

const renderReports = async ({ arrDia, reports, title }) => {
	const doc = newDoc(title);

	const chunks = [];
	const done = new Promise((resolve, reject) => {
		doc.on('data', (c) => chunks.push(c));
		doc.on('end', () => resolve(Buffer.concat(chunks)));
		doc.on('error', reject);
	});

	for (const report of reports) {
		drawReport(doc, arrDia, report);
		await new Promise((r) => setImmediate(r));
	}
	doc.end();
	return done;
};

const renderReport = ({ arrDia, rep, read, previous = null }) =>
	renderReports({ arrDia, reports: [{ rep, read, previous }], title: `Отчет № ${rep.number ?? ''}`.trim() });

module.exports = { renderReport, renderReports, layoutReport, deviations, change, headerLines, plainText, DEFAULT_HEADER, DEFAULT_TITLE };
