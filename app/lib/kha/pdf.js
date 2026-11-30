// PDF протокола КХА на PDFKit по образцу лаборатории (Excel, Times New Roman): шапка ИП на каждой странице,
// номер и пункты 1–9, таблица «элементы строками, пробы столбцами», сноски и исполнитель.
// Шрифт — Liberation Serif: метрики Times New Roman, поэтому столбцы и переносы как в образце.
// Любой текст печатается в ограниченную высоту: текст выше страницы PDFKit сам переносил бы на новые
// страницы, а шапка на каждой странице умножала бы их — один длинный текст ронял бы сервер.

const PDFDocument = require('pdfkit');
const path = require('path');
const fs = require('fs');
const { FIELD_LABELS, SAMPLES_WIDTH, MIN_VALUE_PT, cellText, splitTables } = require('../../public/kha-shared');

const font = (name) => fs.readFileSync(path.join(__dirname, '..', '..', 'fonts', name));
const FONT = { regular: font('LiberationSerif-Regular.ttf'), bold: font('LiberationSerif-Bold.ttf'), italic: font('LiberationSerif-Italic.ttf') };

const PAGE = { width: 595.28, height: 841.89 };
const ML = 42, MR = 34, MT = 24, MB = 24;
const W = PAGE.width - ML - MR;
const FOOTER_H = 18;
const BOTTOM = PAGE.height - MB - FOOTER_H;
const LABEL_W = W * 0.45;
// Блок лаборатории справа в шапке: шире столбца значений, как в образце
const LAB_X = W * 0.36;
const LAB_LINES = 8;
const ROW_H = 14;
// Ширины столбцов таблицы; остальное (SAMPLES_WIDTH) делят пробы текущей таблицы
const COL = { name: 82, symbol: 34, unit: 52, pdk: 48 };
const LINE = 0.6;
// 40 проб × 100 элементов — около 12 страниц; больше — признак сломанных данных
const MAX_PAGES = 60;

class TooLongError extends Error {}

const lines = (s) => String(s ?? '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
// Слово длиннее 40 знаков разбиваем пробелами: такое «слово» PDFKit при переносе мерит посимвольно,
// и память растёт квадратично. В протоколе таких слов не бывает, это мусор при вставке
const breakLong = (s) => String(s ?? '').replace(/\S{41,}/gu, (w) => w.match(/.{1,40}/gu).join(' '));

// Строка в ширину: сначала уменьшаем кегль до min, потом обрезаем с «…» (длину ищем делением пополам)
const fitSize = (doc, text, face, size, min, width) => {
	// символ не уже 0.2 кегля: всё, что дальше, заведомо не поместится и мерить его незачем
	let t = String(text ?? '').slice(0, Math.ceil(width / (min * 0.2)) + 1);
	let s = size;
	doc.font(face);
	while (s > min && doc.fontSize(s).widthOfString(t) > width) s = Math.max(min, s - 0.5);
	doc.fontSize(s);
	if (doc.widthOfString(t) <= width) return { size: s, text: t };
	let lo = 0, hi = t.length;
	while (lo < hi) {
		const mid = Math.ceil((lo + hi) / 2);
		if (doc.widthOfString(t.slice(0, mid) + '…') <= width) lo = mid;
		else hi = mid - 1;
	}
	return { size: s, text: t.slice(0, lo) + '…' };
};
const centered = (doc, text, x, width, y, { face = 'regular', size = 10, min = size } = {}) => {
	const f = fitSize(doc, text, face, size, min, width - 4);
	doc.font(face).fontSize(f.size).fillColor('#000');
	doc.text(f.text, x + (width - doc.widthOfString(f.text)) / 2, y, { lineBreak: false });
};
const left = (doc, text, x, width, y, { face = 'regular', size = 10, min = size } = {}) => {
	const f = fitSize(doc, text, face, size, min, width - 6);
	doc.font(face).fontSize(f.size).fillColor('#000').text(f.text, x + 3, y, { lineBreak: false });
};

// Абзац в ширину не выше maxLines строк: { text, h } для раскладки и draw для рисования с «…» на обрезке
const para = (doc, value, { face = 'regular', size = 10, width, maxLines, align }) => {
	const text = breakLong(value);
	doc.font(face).fontSize(size);
	const h = Math.min(doc.heightOfString(text || ' ', { width }), maxLines * doc.currentLineHeight(true) + 0.5);
	const draw = (x, y) => doc.font(face).fontSize(size).fillColor('#000').text(text, x, y, { width, height: h, ellipsis: true, align });
	return { text, h, draw };
};

// Шапка ИП на каждой странице: название, адрес, линия, справа — блок лаборатории (до 8 строк по 2 строки).
// Адрес почты печатается жирным, как в образце лаборатории
const EMAIL = /([\w.+-]+@[\w-]+\.[\w.-]+)/;
const labLines = (doc, texts) => lines(texts.lab).slice(0, LAB_LINES).map((l, i) => {
	const line = para(doc, l, { face: i ? 'regular' : 'bold', size: 9, width: W - LAB_X, maxLines: 2 });
	if (!i || !EMAIL.test(line.text)) return line;
	const parts = line.text.split(EMAIL).filter(Boolean);
	const draw = (x, y) => parts.forEach((part, n) => {
		const opts = { width: W - LAB_X, height: line.h, ellipsis: true, continued: n < parts.length - 1 };
		doc.font(EMAIL.test(part) ? 'bold' : 'regular').fontSize(9).fillColor('#000');
		if (n) doc.text(part, opts);
		else doc.text(part, x, y, opts);
	});
	return { ...line, draw };
});
const headerHeight = (doc, texts) => 38 + labLines(doc, texts).reduce((h, l) => h + l.h, 0) + 8;
const drawHeader = (doc, texts) => {
	let y = MT;
	centered(doc, texts.org, ML, W, y, { face: 'bold', size: 13, min: 9 });
	centered(doc, texts.address, ML, W, y + 17, { face: 'italic', size: 11, min: 8 });
	doc.lineWidth(0.8).strokeColor('#000').moveTo(ML, y + 33).lineTo(ML + W, y + 33).stroke();
	y += 38;
	for (const l of labLines(doc, texts)) {
		l.draw(ML + LAB_X, y);
		y += l.h;
	}
};

// «ПРОТОКОЛ КХА № 31 от 28.11.2026»; на следующих страницах — с «Продолжение»
const drawTitle = (doc, p, y, continued) => {
	const parts = [
		...(continued ? [['regular', 11, 'Продолжение ']] : []),
		['bold', 12, 'ПРОТОКОЛ КХА №'], ['bold', 13, `     ${p.number}     `], ['regular', 11, 'от'], ['bold', 12, `     ${String(p.date || '').slice(0, 20)}`],
	];
	const width = parts.reduce((w, [face, size, t]) => w + doc.font(face).fontSize(size).widthOfString(t), 0);
	let x = ML + (W - width) / 2;
	for (const [face, size, t] of parts) {
		doc.font(face).fontSize(size).fillColor('#000').text(t, x, y + (13 - size), { lineBreak: false });
		x += doc.widthOfString(t);
	}
};

// Столбцы таблицы с count пробами: x и ширина каждого
const columns = (count) => {
	const sw = SAMPLES_WIDTH / count;
	const cols = [{ key: 'name', w: COL.name }, { key: 'symbol', w: COL.symbol }, { key: 'unit', w: COL.unit }];
	for (let i = 0; i < count; i++) cols.push({ key: 'sample', index: i, w: sw });
	cols.push({ key: 'pdk', w: COL.pdk });
	let x = ML;
	for (const c of cols) {
		c.x = x;
		x += c.w;
	}
	return cols;
};
const tableWidth = () => COL.name + COL.symbol + COL.unit + SAMPLES_WIDTH + COL.pdk;
const grid = (doc, cols, y, h, skip = new Set()) => {
	doc.lineWidth(LINE).strokeColor('#000').rect(ML, y, tableWidth(), h).stroke();
	cols.slice(1).forEach((c, i) => skip.has(i + 1) || doc.moveTo(c.x, y).lineTo(c.x, y + h).stroke());
};

// Блоки протокола по порядку: h — высота, gap — место после, keep — не отрывать от следующего,
// continued — строка таблицы: на новой странице перед ней повторяется шапка этой таблицы
const protocolBlocks = (doc, p) => {
	const blocks = [];
	const valueW = W - LABEL_W;
	blocks.push({ kind: 'title', h: 28, draw: (y) => drawTitle(doc, p, y, false) });

	const field = (key, value, gap = 2) => {
		const label = para(doc, FIELD_LABELS[key], { width: LABEL_W - 6, maxLines: 3 });
		const text = para(doc, value, { width: valueW, maxLines: 10 });
		blocks.push({
			kind: 'field', h: Math.max(label.h, text.h) + 2, gap,
			draw: (y) => {
				label.draw(ML, y);
				text.draw(ML + LABEL_W, y);
			},
		});
	};
	field('sampleName', p.fields.sampleName, 0);
	p.samples.forEach((s, i) => {
		const label = para(doc, s.label, { width: valueW - 18, maxLines: 2 });
		blocks.push({
			kind: 'sample', h: label.h + 1, gap: i === p.samples.length - 1 ? 10 : 0,
			draw: (y) => {
				const n = `${i + 1}.`;
				doc.font('regular').fontSize(10).fillColor('#000').text(n, ML + LABEL_W + 14 - doc.widthOfString(n), y, { lineBreak: false });
				label.draw(ML + LABEL_W + 18, y);
			},
		});
	});
	for (const key of ['customer', 'count', 'document', 'received', 'preparation', 'analysed', 'equipment', 'method']) field(key, p.fields[key]);

	const notice = String(p.texts.notice ?? '').trim();
	if (notice) {
		const text = para(doc, notice, { size: 9.5, width: W, maxLines: 3, align: 'center' });
		blocks.push({ kind: 'notice', h: text.h + 14, draw: (y) => text.draw(ML, y + 10) });
	}
	blocks.push({
		kind: 'table-title', h: 28, keep: true,
		draw: (y) => centered(doc, String(p.texts.title ?? '').trim(), ML, W, y + 10, { face: 'bold', size: 12, min: 9 }),
	});

	const elements = p.elements.filter((e) => e.included);
	const sizes = splitTables(p.samples.length);
	const pdkTitle = para(doc, lines(p.texts.pdkTitle).join(' ') || 'ПДК', { size: 9.5, width: COL.pdk - 6, maxLines: 3, align: 'center' });
	let first = 0;
	sizes.forEach((count, t) => {
		const samples = p.samples.slice(first, first + count);
		const offset = first;
		first += count;
		const cols = columns(count);
		const headH = Math.max(24, pdkTitle.h + 6);
		const head = {
			kind: 'table-head', h: headH, keep: true,
			draw: (y) => {
				grid(doc, cols, y, headH, new Set([1]));
				const mid = y + (headH - 9.5) / 2 - 1;
				centered(doc, 'Элемент', ML, COL.name + COL.symbol, mid, { size: 9.5 });
				centered(doc, 'Размерность', cols[2].x, COL.unit, mid, { size: 9.5, min: 7 });
				samples.forEach((s, i) => centered(doc, String(offset + i + 1), cols[3 + i].x, cols[3 + i].w, mid, { size: 9.5 }));
				pdkTitle.draw(cols.at(-1).x + 3, y + (headH - pdkTitle.h) / 2);
			},
		};
		blocks.push(head);
		elements.forEach((e, i) => {
			blocks.push({
				kind: 'row', h: ROW_H, continued: head, gap: i === elements.length - 1 && t < sizes.length - 1 ? 16 : 0,
				// последние строки протокола уходят на страницу вместе со сносками и подписью
				keep: t === sizes.length - 1 && i >= elements.length - 2,
				draw: (y) => {
					grid(doc, cols, y, ROW_H);
					const ty = y + (ROW_H - 10) / 2 - 0.5;
					left(doc, e.name, cols[0].x, COL.name, ty, { min: 7 });
					centered(doc, e.symbol, cols[1].x, COL.symbol, ty, { min: 7 });
					centered(doc, e.unit, cols[2].x, COL.unit, ty, { min: 7 });
					// значение уменьшается до 4 pt, но не обрезается: страница заранее подсвечивает то, что не влезет и так
					samples.forEach((s, j) => centered(doc, cellText(s, e), cols[3 + j].x, cols[3 + j].w, ty, { min: MIN_VALUE_PT }));
					centered(doc, e.pdk || '-', cols.at(-1).x, COL.pdk, ty, { min: 7 });
				},
			});
		});
		if (!elements.length) blocks.at(-1).keep = false;
	});

	const notes = lines(p.texts.footnotes).slice(0, 6).map((l) => para(doc, l, { size: 8.5, width: W, maxLines: 4 }));
	const notesH = notes.reduce((h, n) => h + n.h + 2, 0);
	blocks.push({
		kind: 'end', h: 12 + notesH + 30,
		draw: (y) => {
			let ty = y + 12;
			for (const n of notes) {
				n.draw(ML, ty);
				ty += n.h + 2;
			}
			ty += 14;
			doc.font('regular').fontSize(10).fillColor('#000').text('Исполнитель', ML, ty, { lineBreak: false });
			const who = fitSize(doc, String(p.texts.executor ?? '').trim(), 'regular', 11, 8, W / 2);
			doc.font('regular').fontSize(who.size).text(who.text, ML + W - 20 - doc.widthOfString(who.text), ty - 1, { lineBreak: false });
		},
	});
	return blocks;
};

// Раскладка по страницам: блок, не влезающий до колонтитула, уходит на новую страницу вместе с теми,
// от кого его нельзя отрывать; строка таблицы на новой странице получает шапку своей таблицы
const paginate = (blocks, firstTop, nextTop) => {
	const pages = [[]];
	let y = firstTop, top = firstTop;
	blocks.forEach((block, i) => {
		let need = block.h;
		for (let j = i; blocks[j].keep && blocks[j + 1]; j++) need += blocks[j + 1].h;
		if (y + need > BOTTOM && y > top) {
			pages.push([]);
			y = top = nextTop;
			if (block.continued) {
				pages.at(-1).push({ block: block.continued, y });
				y += block.continued.h;
			}
		}
		pages.at(-1).push({ block, y });
		y += block.h + (block.gap || 0);
	});
	if (pages.length > MAX_PAGES) throw new TooLongError(`Протокол не помещается в ${MAX_PAGES} страниц`);
	return pages;
};

const newDoc = (title) => {
	const doc = new PDFDocument({
		size: 'A4', margin: 0, autoFirstPage: false,
		info: { Title: title, Author: 'Лаборатория химического анализа' },
	});
	for (const [name, data] of Object.entries(FONT)) doc.registerFont(name, data);
	return doc;
};

const layout = (doc, p) => {
	const headerH = MT + headerHeight(doc, p.texts);
	return paginate(protocolBlocks(doc, p), headerH, headerH + 28);
};

// Раскладка без рисования — для тестов: [[{ kind, y, h }]] по страницам
const layoutProtocol = (p) => layout(newDoc(''), p).map((items) => items.map(({ block, y }) => ({ kind: block.kind, y, h: block.h })));

const renderProtocol = (p) => {
	const doc = newDoc(`Протокол КХА № ${p.number} от ${String(p.date || '').slice(0, 20)}`.trim());
	const chunks = [];
	const done = new Promise((resolve, reject) => {
		doc.on('data', (c) => chunks.push(c));
		doc.on('end', () => resolve(Buffer.concat(chunks)));
		doc.on('error', reject);
	});
	const pages = layout(doc, p);
	// страницы добавляем только мы; лишняя — значит, текст вылез за свою высоту: останавливаемся, а не множим их
	let added = 0;
	doc.on('pageAdded', () => {
		if (++added > pages.length) throw new Error('PDF протокола: текст вышел за свою высоту');
	});
	const headerH = MT + headerHeight(doc, p.texts);
	pages.forEach((items, n) => {
		doc.addPage();
		drawHeader(doc, p.texts);
		if (n) drawTitle(doc, p, headerH + 4, true);
		for (const { block, y } of items) block.draw(y);
		const fy = PAGE.height - MB - 10;
		doc.font('regular').fontSize(9).fillColor('#000').text(`Страница ${n + 1}`, ML, fy, { lineBreak: false });
		doc.text(`Всего страниц ${pages.length}`, ML + 110, fy, { lineBreak: false });
	});
	doc.end();
	return done;
};

module.exports = { renderProtocol, layoutProtocol, columns, TooLongError, MAX_PAGES };
