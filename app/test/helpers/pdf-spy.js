// Подгружается в дочерний server.js (NODE_OPTIONS=--require): каждая строка, которую PDFKit
// печатает в отчёт, дописывается в DATA_DIR/pdf-text.log — тест проверяет, что попало в PDF.
// Текст в самом PDF закодирован подмножеством шрифта, искать его там нельзя.

const fs = require('fs');
const path = require('path');
const PDFDocument = require('pdfkit');

const log = path.join(process.env.DATA_DIR, 'pdf-text.log');
const text = PDFDocument.prototype.text;
PDFDocument.prototype.text = function (value, ...rest) {
	fs.appendFileSync(log, String(value) + '\n');
	return text.call(this, value, ...rest);
};
