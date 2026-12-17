// Протокол КХА на настоящем server.js: вход, защита, загрузка Excel, протоколы, PDF.

const { describe, test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const ExcelJS = require('exceljs');
const JSZip = require('jszip');
const { DatabaseSync } = require('node:sqlite');
const { XLSX, USER, PASSWORD, startServer } = require('./helpers/server');

const fixture = fs.readFileSync(path.join(__dirname, 'fixtures', 'kha.xlsx'));
const pdfSpy = path.join(__dirname, 'helpers', 'pdf-spy.js');
const year = Number(new Date().toLocaleDateString('en-CA', { timeZone: 'Europe/Moscow' }).slice(0, 4));
// страница шлёт протокол без значений из файла: у проб только id, подпись и ручные правки
const editable = (p) => ({
	number: p.number, date: p.date, fields: p.fields, datesToCheck: p.datesToCheck, texts: p.texts, elements: p.elements,
	samples: p.samples.map((s) => ({ id: s.id, label: s.label, manual: s.manual })),
});

describe('протокол КХА: /kha', () => {
	let s;
	const kha = (method, url, opts = {}) => s.json(method, '/kha' + url, { ...opts, root: true });
	const raw = (method, url, opts = {}) => s.request(method, '/kha' + url, { ...opts, root: true });
	const upload = (buffer = fixture, name = 'kha.xlsx') => kha('POST', '/api/uploads', { body: buffer, headers: { 'Content-Type': XLSX, 'X-File-Name': encodeURIComponent(name) } });
	const save = (p, change = {}) => kha('PUT', `/api/protocols/${p.id}`, { body: { protocol: { ...editable(p), ...change }, rev: p.rev } });
	const pdfText = () => fs.readFileSync(path.join(s.dataDir, 'pdf-text.log'), 'utf8');

	before(async () => {
		s = await startServer({ env: { NODE_OPTIONS: `--require ${pdfSpy}` } });
	});
	after(async () => {
		await s.stop();
		fs.rmSync(s.dataDir, { recursive: true, force: true });
	});

	test('без входа: страница уводит на /kha/login, API — 401, PDF — страница входа', async () => {
		const page = await raw('GET', '/');
		assert.deepEqual([page.status, page.headers.get('location')], [302, '/kha/login']);
		const login = await raw('GET', '/login');
		assert.equal(login.status, 200);
		const loginHtml = await login.text();
		assert.match(loginHtml, /<title>Вход · Протокол КХА · ПЛАЗМА-МС<\/title>/);
		assert.match(loginHtml, /Протокол КХА\. Протоколы КХА: элементы по пробам и ПДК/);
		assert.match(loginHtml, /<a class="all-apps" href="\/">Все анализы<\/a>/);
		assert.equal((await kha('GET', '/api/protocols')).status, 401);
		const pdf = await raw('GET', '/api/protocols/1/pdf');
		assert.equal(pdf.status, 401);
		assert.match(await pdf.text(), /href="\/kha\/login"/);
		assert.deepEqual([(await s.request('GET', '/kha', { root: true })).headers.get('location')], ['/kha/']);
	});

	test('вход общий с морем; стартовая страница и переключатель знают о КХА', async () => {
		const res = await raw('POST', '/api/login', { body: { user: USER, password: PASSWORD }, auth: false });
		assert.equal(res.status, 204);
		await s.login();
		// переключатель — в шаблоне, а шаблон уходит в браузер готовой функцией render (lib/template.js)
		// статичная часть шаблона лежит в render.js строкой HTML с экранированными кавычками
		const html = (await (await raw('GET', '/assets/render.js')).text()).replaceAll('\\"', '"');
		assert.match(html, /<summary aria-label="Анализ: Протокол КХА\. Сменить">Протокол КХА<\/summary>/);
		assert.match(html, /<a href="\/sea\/">Морская вода<\/a>/);
		const start = await (await s.request('GET', '/', { root: true })).text();
		assert.match(start, /<a class="app-link" href="\/kha\/"><strong>Протокол КХА<\/strong>/);
		// стартовая: вошедшему — «Выйти», в подвале — значок тестов и ссылка на исходный код
		assert.match(start, /<p class="signed">Вы вошли\. <button class="btn btn-ghost" type="button" id="logout">Выйти<\/button><\/p>/);
		assert.match(start, /actions\/workflows\/tests\.yml\/badge\.svg\?branch=main/);
		assert.match(start, /<a href="https:\/\/github\.com\/tukamatii\/plazma-ms">Исходный код на GitHub<\/a>/);
		assert.match(await (await s.request('GET', '/', { root: true, auth: false })).text(), /Выберите анализ — вход общий/);
		// логотип ведёт на стартовую, переключатель — кнопка с названием анализа
		assert.match(html, /<a class="brand-home" href="\/" title="Все анализы">/);
		assert.equal((await raw('GET', '/assets/kha-shared.js')).status, 200);
		assert.equal((await kha('PUT', '/api/settings', { body: {}, headers: { Origin: 'https://evil.example' } })).status, 403);
	});

	test('загрузка: пробы первой вкладки, мусор и не-Excel отклоняются', async () => {
		assert.equal((await upload(Buffer.from('not a zip'))).body.message, 'Нужен файл Excel в формате .xlsx');
		const res = await upload();
		assert.equal(res.status, 201);
		assert.deepEqual([res.body.upload.sampleCount, res.body.upload.current], [5, true]);
		const samples = (await kha('GET', `/api/uploads/${res.body.upload.id}/samples`)).body;
		assert.equal(samples.sheet, 'Результаты');
		assert.deepEqual(samples.samples.map((x) => [x.row, x.filled]), [[2, 59], [3, 59], [4, 59], [5, 59], [6, 59]]);
		assert.deepEqual([samples.unknownHeaders, samples.missingElements], [[], []]);
		const list = (await kha('GET', '/api/uploads')).body;
		assert.deepEqual([list.uploads.length, list.headers.length, list.keepDays], [1, 59, 365]);
	});

	test('первый протокол года спрашивает номер, следующий берёт его из счёта и поля из прошлого', async () => {
		const uploadId = (await kha('GET', '/api/uploads')).body.uploads[0].id;
		const ask = await kha('POST', '/api/protocols', { body: { uploadId, rows: [2] } });
		assert.deepEqual([ask.status, ask.body.needNumber], [400, year]);
		assert.deepEqual((await kha('GET', '/api/protocols')).body.next, { year, number: null, suggest: year === 2026 ? 32 : 1 });
		const first = (await kha('POST', '/api/protocols', { body: { uploadId, rows: [2], number: 31 } })).body.protocol;
		assert.deepEqual([first.number, first.samples.length, first.issued], [31, 1, false]);
		const saved = await save(first, { fields: { ...first.fields, customer: 'Иванов И.И.', count: 'Один образец.', received: '25.11.2026', analysed: '26.11.2026' } });
		assert.equal(saved.status, 200);
		assert.equal((await save(first)).status, 409, 'устаревшая ревизия');

		const second = (await kha('POST', '/api/protocols', { body: { uploadId, rows: [3, 4] } })).body.protocol;
		assert.deepEqual([second.number, second.fields.customer, second.fields.received, second.datesToCheck], [32, '', '25.11.2026', ['received', 'analysed']]);
		const list = (await kha('GET', '/api/protocols')).body;
		assert.deepEqual(list.protocols.map((p) => p.number), [32, 31]);
		assert.deepEqual(list.next, { year, number: 33, suggest: year === 2026 ? 32 : 1 });
		const samples = (await kha('GET', `/api/uploads/${uploadId}/samples`)).body.samples;
		assert.deepEqual(samples.find((x) => x.row === 2).protocols.map((p) => p.number), [31]);
	});

	test('правка значений: ручная правка хранится отдельно, значения файла страница не меняет', async () => {
		const [p] = (await kha('GET', '/api/protocols')).body.protocols;
		const full = (await kha('GET', `/api/protocols/${p.id}`)).body.protocol;
		const input = editable(full);
		input.samples[0] = { ...input.samples[0], manual: { Na: '68' }, values: { Na: 'подмена' } };
		const res = await kha('PUT', `/api/protocols/${p.id}`, { body: { protocol: input, rev: full.rev } });
		assert.equal(res.status, 200);
		assert.deepEqual([res.body.protocol.samples[0].manual.Na, res.body.protocol.samples[0].values.Na], ['68', 68.3]);
		const bad = await kha('PUT', `/api/protocols/${p.id}`, { body: { protocol: { ...input, number: 'x' }, rev: res.body.protocol.rev } });
		assert.deepEqual([bad.status, bad.body.message], [400, 'Номер протокола — целое число от 1 до 99999']);
	});

	test('пробы из другой загрузки и обновление значений из свежего файла', async () => {
		const [p] = (await kha('GET', '/api/protocols')).body.protocols;
		const old = (await kha('GET', '/api/protocols/' + p.id)).body.protocol;
		const fresh = (await upload(fixture, 'Новая.xlsx')).body.upload;
		const added = await kha('POST', `/api/protocols/${p.id}/samples`, { body: { uploadId: fresh.id, rows: [5], rev: old.rev } });
		assert.deepEqual([added.status, added.body.added, added.body.protocol.samples.length], [200, 1, 3]);
		// сначала только показ: что изменится и откуда возьмутся пробы, протокол не меняется
		const preview = await kha('POST', `/api/protocols/${p.id}/refresh`, { body: { rev: added.body.protocol.rev } });
		assert.deepEqual([preview.status, preview.body.preview, preview.body.protocol, preview.body.changes], [200, true, undefined, []]);
		assert.deepEqual(preview.body.sources.map((x) => x.to), ['Новая.xlsx, стр. 3', 'Новая.xlsx, стр. 4']);
		assert.equal((await kha('GET', `/api/protocols/${p.id}`)).body.protocol.rev, added.body.protocol.rev);
		const refreshed = await kha('POST', `/api/protocols/${p.id}/refresh`, { body: { rev: added.body.protocol.rev, apply: true } });
		assert.equal(refreshed.status, 200);
		// значения те же, но пробы теперь из свежей загрузки; ручная правка осталась
		assert.deepEqual(refreshed.body.changes, []);
		assert.deepEqual(refreshed.body.protocol.samples.map((x) => x.uploadId), [fresh.id, fresh.id, fresh.id]);
		assert.equal(refreshed.body.protocol.samples[0].manual.Na, '68');
	});

	test('PDF: имя по протоколу, текст образца, первый PDF запускает отсчёт выдачи', async () => {
		const p = (await kha('GET', '/api/protocols')).body.protocols.find((x) => x.number === 31);
		fs.rmSync(path.join(s.dataDir, 'pdf-text.log'), { force: true });
		const res = await raw('GET', `/api/protocols/${p.id}/pdf`);
		assert.equal(res.status, 200);
		assert.equal(res.headers.get('content-type'), 'application/pdf');
		const date = (await kha('GET', `/api/protocols/${p.id}`)).body.protocol.date.split('.').reverse().join('_');
		assert.match(res.headers.get('content-disposition'), new RegExp(`filename\\*=UTF-8''${encodeURIComponent(`${date}_Иванов_ПКХА_31_${String(year).slice(-2)}`)}\\.pdf`));
		const text = pdfText();
		for (const part of ['Название лаборатории', 'ПРОТОКОЛ КХА №', '1П17.11.2026 Иванов И.И.', 'Литий', '< 0.03', '0.256', 'Продолжение ', 'Исполнитель', 'И.О. Фамилия', 'Всего страниц 2']) {
			assert.ok(text.includes(part), part);
		}
		// GET PDF ничего не меняет; отсчёт до выдачи запускает страница отдельным POST
		assert.equal((await kha('GET', `/api/protocols/${p.id}`)).body.protocol.firstPdfAt, null);
		assert.equal((await kha('POST', `/api/protocols/${p.id}/printed`, { headers: { Origin: 'https://evil.example' } })).status, 403);
		const printed = (await kha('POST', `/api/protocols/${p.id}/printed`)).body.protocol;
		assert.ok(printed.firstPdfAt && printed.issuesAt && !printed.issued);
		assert.equal((await raw('GET', '/api/protocols/999/pdf')).status, 404);
	});

	test('PDF без проб или без элементов не собирается и отсчёт не запускает', async () => {
		const p = (await kha('GET', '/api/protocols')).body.protocols.find((x) => x.number === 32);
		const full = (await kha('GET', `/api/protocols/${p.id}`)).body.protocol;
		const none = await save(full, { elements: full.elements.map((e) => ({ ...e, included: false })) });
		assert.equal(none.status, 200);
		const pdf = await raw('GET', `/api/protocols/${p.id}/pdf`);
		assert.deepEqual([pdf.status, await pdf.text()], [400, 'В протоколе не отмечен ни один элемент. PDF не собран.']);
		assert.equal((await kha('POST', `/api/protocols/${p.id}/printed`)).status, 400);
		assert.equal((await kha('GET', `/api/protocols/${p.id}`)).body.protocol.firstPdfAt, null);
		assert.equal((await save(none.body.protocol, { elements: full.elements })).status, 200);
	});

	test('выданный протокол: правка и удаление — 423, «Открыть для правки» снимает', async () => {
		const p = (await kha('GET', '/api/protocols')).body.protocols.find((x) => x.number === 31);
		// сутки после первого PDF прошли: сдвигаем отметку в прошлое прямо в базе
		const db = new DatabaseSync(path.join(s.dataDir, 'plazma.db'));
		db.exec('PRAGMA busy_timeout = 5000');
		db.prepare('UPDATE kha_protocols SET first_pdf_at = ? WHERE id = ?').run('2000-01-01T00:00:00.000Z', p.id);
		db.close();
		const issued = (await kha('GET', `/api/protocols/${p.id}`)).body.protocol;
		assert.equal(issued.issued, true);
		const locked = await save(issued, { fields: { ...issued.fields, customer: 'Другой' } });
		assert.deepEqual([locked.status, locked.body.message], [423, 'Протокол выдан и закрыт для правок. Нажмите «Открыть для правки»']);
		assert.equal((await kha('DELETE', `/api/protocols/${p.id}`)).status, 423);
		assert.equal((await raw('GET', `/api/protocols/${p.id}/pdf`)).status, 200, 'выданный печатается');
		const reopened = (await kha('POST', `/api/protocols/${p.id}/reopen`)).body.protocol;
		assert.deepEqual([reopened.issued, reopened.firstPdfAt], [false, null]);
		assert.equal((await save(reopened, { fields: { ...reopened.fields, customer: 'Другой' } })).status, 200);
	});

	test('«Закрыть для правок» закрывает протокол сразу; пустой протокол не закрывается', async () => {
		const p = (await kha('GET', '/api/protocols')).body.protocols.find((x) => x.number === 32);
		assert.equal((await kha('POST', `/api/protocols/${p.id}/issue`, { headers: { Origin: 'https://evil.example' } })).status, 403);
		const issued = (await kha('POST', `/api/protocols/${p.id}/issue`)).body.protocol;
		assert.equal(issued.issued, true);
		assert.ok(Math.abs(Date.parse(issued.issuesAt) - Date.now()) < 60000, 'выдан сейчас');
		assert.equal((await save(issued)).status, 423);
		const reopened = (await kha('POST', `/api/protocols/${p.id}/reopen`)).body.protocol;
		const empty = (await save(reopened, { elements: reopened.elements.map((e) => ({ ...e, included: false })) })).body.protocol;
		const refused = await kha('POST', `/api/protocols/${p.id}/issue`);
		assert.deepEqual([refused.status, refused.body.message], [400, 'В протоколе не отмечен ни один элемент.']);
		assert.equal((await save(empty, { elements: reopened.elements })).status, 200);
	});

	test('zip-бомба с поддельными размерами и раздутая первая вкладка не принимаются', async () => {
		const zip = await JSZip.loadAsync(fixture);
		zip.file('xl/media/big.bin', Buffer.alloc(60 * 1024 * 1024));
		const bomb = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
		const name = Buffer.from('xl/media/big.bin');
		// в локальном заголовке и в оглавлении размер после распаковки подделан на 100 байт
		for (const [sig, at, nameAt] of [[0x04034b50, 22, 30], [0x02014b50, 24, 46]]) {
			for (let i = 0; i < bomb.length - 4; i++) {
				if (bomb.readUInt32LE(i) === sig && bomb.subarray(i + nameAt, i + nameAt + name.length).equals(name)) bomb.writeUInt32LE(100, i + at);
			}
		}
		const res = await upload(bomb, 'bomb.xlsx');
		assert.deepEqual([res.status, res.body.message], [400, 'Файл слишком большой после распаковки. Удалите из книги картинки и лишние листы']);
		assert.equal((await s.request('GET', '/healthz', { root: true })).status, 200);

		const workbook = new ExcelJS.Workbook();
		const sheet = workbook.addWorksheet('Результаты');
		const text = 'x'.repeat(50);
		for (let c = 2; c <= 200; c++) sheet.getCell(1, c).value = 'E' + c;
		for (let r = 2; r <= 500; r++) {
			sheet.getCell(r, 1).value = 'M' + r;
			for (let c = 2; c <= 200; c++) sheet.getCell(r, c).value = text;
		}
		// 100 тысяч ячеек весят в zip меньше мегабайта, но лист после распаковки больше 2 МБ — до ExcelJS не доходит
		const huge = await upload(Buffer.from(await workbook.xlsx.writeBuffer()), 'huge.xlsx');
		assert.equal(huge.status, 400);
		assert.match(huge.body.message, /слишком большой после распаковки/);

	});

	test('удаление черновика и «Вернуть»; последнюю загрузку удалить нельзя', async () => {
		const p = (await kha('GET', '/api/protocols')).body.protocols.find((x) => x.number === 32);
		assert.equal((await kha('DELETE', `/api/protocols/${p.id}`)).status, 204);
		assert.equal((await kha('GET', `/api/protocols/${p.id}`)).status, 404);
		// удалённый лежит в корзине
		assert.equal((await kha('GET', '/api/protocols')).body.trashCount, 1);
		assert.deepEqual((await kha('GET', '/api/protocols/trash')).body.protocols.map((x) => [x.id, x.number, !!x.deletedAt]), [[p.id, 32, true]]);
		assert.equal((await kha('DELETE', `/api/protocols/${p.id}/forever`, { headers: { Origin: 'https://evil.example' } })).status, 403);
		assert.equal((await kha('POST', `/api/protocols/${p.id}/restore`)).status, 200);
		assert.equal((await kha('GET', `/api/protocols/${p.id}`)).status, 200);
		const uploads = (await kha('GET', '/api/uploads')).body.uploads;
		assert.equal((await kha('DELETE', `/api/uploads/${uploads[0].id}`)).status, 409);
		assert.equal((await kha('DELETE', `/api/uploads/${uploads[1].id}`)).status, 204);
		// протокол из удалённой загрузки печатается: у него свои копии значений
		assert.equal((await raw('GET', `/api/protocols/${p.id}/pdf`)).status, 200);
	});

	test('корзина: «Удалить навсегда» — только из корзины, номер второй раз не выдаётся', async () => {
		const uploadId = (await kha('GET', '/api/uploads')).body.uploads[0].id;
		const p = (await kha('POST', '/api/protocols', { body: { uploadId, rows: [2] } })).body.protocol;
		const big = (await save(p, { number: 90 })).body.protocol;
		assert.equal((await kha('DELETE', `/api/protocols/${big.id}/forever`)).status, 404, 'сначала в корзину');
		assert.equal((await kha('DELETE', `/api/protocols/${big.id}`)).status, 204);
		assert.equal((await kha('DELETE', `/api/protocols/${big.id}/forever`)).status, 204);
		assert.equal((await kha('GET', '/api/protocols/trash')).body.protocols.some((x) => x.id === big.id), false);
		assert.equal((await kha('GET', '/api/protocols')).body.next.number, 91);
	});
});

test('реквизиты лаборатории для первого протокола — из data/kha-texts.json на сервере, не из репозитория', async (t) => {
	const { tempDir } = require('./helpers/server');
	const dataDir = tempDir();
	fs.writeFileSync(path.join(dataDir, 'kha-texts.json'), JSON.stringify({ texts: { org: 'ИП Тестовая лаборатория', executor: 'Т.Т. Тестов', extra: 'не берётся' } }));
	const s = await startServer({ dataDir });
	t.after(async () => {
		await s.stop();
		fs.rmSync(dataDir, { recursive: true, force: true });
	});
	await s.login();
	const kha = (method, url, opts = {}) => s.json(method, '/kha' + url, { ...opts, root: true });
	const up = await kha('POST', '/api/uploads', { body: fixture, headers: { 'Content-Type': XLSX, 'X-File-Name': 'kha.xlsx' } });
	const { protocol } = (await kha('POST', '/api/protocols', { body: { uploadId: up.body.upload.id, rows: [2], number: 1 } })).body;
	assert.deepEqual([protocol.texts.org, protocol.texts.executor, protocol.texts.address, protocol.texts.extra], ['ИП Тестовая лаборатория', 'Т.Т. Тестов', 'Адрес и телефон', undefined]);
});
