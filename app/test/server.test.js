// Интеграционные тесты: настоящий server.js на временной папке данных и свободном порту.

const { describe, test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const JSZip = require('jszip');

const { root, fixture, XLSX, USER, PASSWORD, today, yy, tempDir, freePort, runServer, startServer, fixtureWith } = require('./helpers/server');

describe('сервер: вход, защита, настройки, пробы, выгрузка, история', () => {
	let s;
	before(async () => {
		s = await startServer();
	});
	after(async () => {
		await s.stop();
		fs.rmSync(s.dataDir, { recursive: true, force: true });
	});

	test('без входа: страница уводит на /sea/login, API отвечает 401', async () => {
		assert.equal((await s.request('GET', '/healthz', { root: true })).status, 200);
		const page = await s.request('GET', '/');
		assert.equal(page.status, 302);
		assert.equal(page.headers.get('location'), '/sea/login');
		assert.equal((await s.request('GET', '/login')).status, 200);
		const api = await s.json('GET', '/api/settings');
		assert.equal(api.status, 401);
		assert.equal(api.body.message, 'Сессия закончилась, войдите снова');
		// PDF открывается в окне браузера — там страница со ссылкой на вход, а не JSON
		const pdf = await s.request('GET', '/api/uploads/1/samples/7/pdf');
		assert.equal(pdf.status, 401);
		assert.match(pdf.headers.get('content-type'), /^text\/html/);
		assert.match(await pdf.text(), /href="\/sea\/login"/);
	});

	test('корень сайта: стартовая страница без входа, старые адреса ведут под /sea', async () => {
		const start = await s.request('GET', '/', { root: true, auth: false });
		assert.equal(start.status, 200);
		const html = await start.text();
		assert.match(html, /<a class="app-link" href="\/sea\/"><strong>Морская вода<\/strong>/);
		assert.doesNotMatch(html, /<!-- apps -->/);
		for (const [url, location] of [['/login', '/sea/login'], ['/sea', '/sea/']]) {
			const res = await s.request('GET', url, { root: true });
			assert.deepEqual([res.status, res.headers.get('location')], [302, location], url);
		}
		// вкладка, открытая до переезда, шлёт запросы по старым адресам: понятный ответ, вход там не проверяется
		const old = await s.json('PUT', '/api/settings', { body: {}, root: true });
		assert.deepEqual([old.status, old.body.message], [410, 'Приложение переехало. Обновите страницу']);
		const oldLogin = await s.request('POST', '/api/login', { body: { user: USER, password: PASSWORD }, auth: false, root: true });
		assert.deepEqual([oldLogin.status, oldLogin.headers.get('set-cookie')], [410, null]);
		assert.equal((await s.request('GET', '/assets/app.js', { root: true })).status, 404);
		assert.equal((await s.request('GET', '/assets/app.js')).status, 200);
	});

	test('неверный вход — 401 с задержкой; верный — cookie', async () => {
		const started = Date.now();
		const wrong = await s.json('POST', '/api/login', { body: { user: USER, password: 'nope' }, auth: false });
		assert.equal(wrong.status, 401);
		assert.equal(wrong.body.message, 'Неверный логин или пароль');
		assert.ok(Date.now() - started >= 350, 'задержка против перебора');
		assert.equal((await s.json('POST', '/api/login', { body: ['x'], auth: false })).status, 401);
		const ok = await s.login();
		assert.equal(ok.status, 204);
		assert.match(ok.headers.get('set-cookie'), /^plazma_session=.+HttpOnly; SameSite=Strict/);
		// вход общий для сайта: cookie на весь домен, не только на /sea
		assert.match(ok.headers.get('set-cookie'), /Path=\/(;|$)/);
		const page = await s.request('GET', '/');
		assert.equal(page.status, 200);
		// переключатель анализов в шапке: текущий, список из lib/apps.js и стартовая страница
		// разметка шаблона уходит в браузер готовой функцией render (lib/template.js)
		assert.match(await page.text(), /<div id="app" v-cloak><\/div>/);
		// статичная часть шаблона лежит в render.js строкой HTML с экранированными кавычками
		const html = (await (await s.request('GET', '/assets/render.js')).text()).replaceAll('\\"', '"');
		assert.match(html, /<summary aria-label="Анализ: Морская вода\. Сменить">Морская вода<\/summary>/);
		assert.match(html, /<a href="\/sea\/" aria-current="page">Морская вода<\/a>/);
		assert.match(html, /<a href="\/">Все анализы<\/a>/);
		assert.equal((await s.request('GET', '/login')).headers.get('location'), '/sea/');
	});

	test('строгая маршрутизация: /sea/api/login/, /sea/API/login и /SEA/api/login — не вход', async () => {
		for (const [url, root] of [['/api/login/'], ['/API/login'], ['/SEA/api/login', true], ['/sea/api/login/', true]]) {
			const res = await s.request('POST', url, { body: { user: USER, password: PASSWORD }, auth: false, root });
			assert.ok([401, 404].includes(res.status), `${url}: ${res.status}`);
			assert.equal(res.headers.get('set-cookie'), null, url);
			assert.doesNotMatch(await res.text(), /Неверный логин или пароль/, url);
		}
	});

	test('чужой Origin — 403, свой — пропускается; неизвестный адрес — 404', async () => {
		const foreign = await s.json('PUT', '/api/settings', { body: {}, headers: { Origin: 'https://evil.example' } });
		assert.equal(foreign.status, 403);
		const own = await s.json('PUT', '/api/settings', { body: {}, headers: { Origin: s.base } });
		assert.equal(own.status, 200);
		assert.equal((await s.json('GET', '/api/nope')).status, 404);
		// битый %-код в адресе — ошибка запроса, а не сервера
		const bad = await s.json('GET', '/api/uploads/%E0%A4%A/samples');
		assert.deepEqual([bad.status, bad.body.message], [400, 'Неверный запрос']);
	});

	test('CSP: скрипты и стили только свои, без unsafe-*; у PDF её нет — она ломает просмотрщик браузера', async () => {
		for (const [url, opts] of [['/', { root: true, auth: false }], ['/login', { auth: false }], ['/', {}]]) {
			const res = await s.request('GET', url, opts);
			const csp = res.headers.get('content-security-policy');
			assert.match(csp, /script-src 'self'; style-src 'self';.*frame-ancestors 'none'/, url);
			assert.doesNotMatch(csp, /unsafe-/, url);
			const html = await res.text();
			assert.doesNotMatch(html, /<script>|<style|\sstyle=/, url);
		}
		// страница анализа: #app пустой, функцию render отдаёт сервер, Vue — без компилятора
		const page = await (await s.request('GET', '/')).text();
		assert.match(page, /<div id="app" v-cloak><\/div>/);
		assert.match(page, /vue-3\.5\.13\.runtime\.global\.prod\.js/);
		const render = await s.request('GET', '/assets/render.js');
		assert.equal(render.status, 200);
		assert.match(render.headers.get('content-type'), /javascript/);
		assert.match(await render.text(), /^window\.PLAZMA_RENDER = \(function \(\) \{[\s\S]*function render\(_ctx, _cache\)/);
		const pdf = await s.request('GET', '/api/uploads/1/samples/7/pdf');
		assert.equal(pdf.headers.get('content-security-policy'), null);
	});


	test('настройки: частичное сохранение, конфликт, неверный формат', async () => {
		const { body: settings } = await s.json('GET', '/api/settings');
		assert.equal(settings.elements.length, 60);
		assert.match(settings.headerDefaults.header, /^ООО «Плазма-МС»\n/);
		assert.equal(settings.headerDefaults.title, 'Результаты анализа воды морского аквариума');
		const saved = await s.json('PUT', '/api/settings', { body: { common: { ...settings.common, pribor: 'ICP-MS' }, commonRev: settings.commonRev } });
		assert.deepEqual(saved.body, { commonRev: settings.commonRev + 1, elementsRev: settings.elementsRev });
		const stale = await s.json('PUT', '/api/settings', { body: { common: settings.common, commonRev: settings.commonRev } });
		assert.equal(stale.status, 409);
		assert.equal(stale.body.conflict, 'common');
		assert.equal((await s.json('GET', '/api/settings')).body.common.pribor, 'ICP-MS');
		for (const bad of [{ elements: {}, elementsRev: 1 }, { elements: [], elementsRev: 'x' }, { common: [] , commonRev: 1 }, { elements: Array(501).fill({}), elementsRev: 1 }]) {
			assert.equal((await s.json('PUT', '/api/settings', { body: bad })).status, 400, JSON.stringify(bad).slice(0, 40));
		}
		const badJson = await s.json('PUT', '/api/settings', { body: '{oops' });
		assert.deepEqual([badJson.status, badJson.body.message], [400, 'Неверный JSON']);
	});

	test('загрузка: не xlsx, битый архив, xlsx-бомба, больше 5 МБ', async () => {
		const notXlsx = await s.json('POST', '/api/uploads', { body: Buffer.from('hello'), headers: { 'Content-Type': XLSX } });
		assert.deepEqual([notXlsx.status, notXlsx.body.message], [400, 'Нужен файл Excel в формате .xlsx']);
		const broken = await s.json('POST', '/api/uploads', { body: Buffer.from('PK broken'), headers: { 'Content-Type': XLSX } });
		assert.equal(broken.status, 400);
		assert.match(broken.body.message, /Не получилось прочитать файл/);

		const bomb = new JSZip();
		bomb.file('xl/huge.xml', Buffer.alloc(31 * 1024 * 1024, 32));
		const bombed = await s.json('POST', '/api/uploads', { body: await bomb.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' }), headers: { 'Content-Type': XLSX } });
		assert.equal(bombed.status, 400);
		assert.match(bombed.body.message, /слишком большой после распаковки/);

		const huge = await s.json('POST', '/api/uploads', { body: Buffer.alloc(5 * 1024 * 1024 + 10, 80), headers: { 'Content-Type': XLSX } });
		assert.deepEqual([huge.status, huge.body.message], [413, 'Файл больше 5 МБ']);
		const wrongType = await s.json('POST', '/api/uploads', { body: fixture, headers: { 'Content-Type': 'text/plain' } });
		assert.equal(wrongType.status, 400);
		assert.deepEqual((await s.json('GET', '/api/uploads')).body.uploads, []);
	});

	let first;
	test('загрузка файла: проба за пробой, имя без управляющих символов', async () => {
		const res = await s.upload(fixture, 'Ноябрь\u0007.xlsx');
		assert.equal(res.status, 201);
		first = res.body.upload;
		assert.deepEqual([first.name, first.current, first.hasSnapshot, first.sampleCount, res.body.removed], ['Ноябрь.xlsx', true, false, 33, 0]);
		const { body } = await s.json('GET', `/api/uploads/${first.id}/samples`);
		assert.equal(body.samples.length, 33);
		assert.equal(body.settingsMode, 'live');
		assert.equal(body.warning, null);
		assert.equal(body.labels['Results!E'], 'Na');
		assert.deepEqual(res.body.labelChanges, []);
		assert.deepEqual(body.samples[0], {
			row: 7, mark: '1М23.11.2026 Клиент 1', number: `001-${yy}`, zakaz4ik: 'Клиент 1', dateOtb: '23.11.2026', obem: '', include: false, deleted: false,
			comment: '', compareUpload: '', compareMark: '',
			counts: body.samples[0].counts, outside: body.samples[0].outside,
		});
		// карточка пробы показывает показатели вне нормы без отдельного запроса
		assert.equal(body.samples[0].outside.length, body.samples[0].counts.high + body.samples[0].counts.low);
	});

	test('правки проб: валидация и сохранение', async () => {
		const url = `/api/uploads/${first.id}/samples`;
		for (const bad of [{}, { edits: {} }, { edits: [{ mark: '' }] }, { edits: [{ mark: 1 }] }, { edits: Array(1001).fill({ mark: 'x' }) }]) {
			assert.equal((await s.json('PATCH', url, { body: bad })).status, 400, JSON.stringify(bad).slice(0, 40));
		}
		const ok = await s.json('PATCH', url, { body: { edits: [{ mark: '1М18.11.2026 Клиент 3', zakaz4ik: 'Иванов', obem: '300', include: true }] } });
		assert.equal(ok.status, 204);
		const sample = (await s.json('GET', url)).body.samples.find((x) => x.row === 9);
		assert.deepEqual([sample.zakaz4ik, sample.obem, sample.number], ['Иванов', '300', `003-${yy}`]);
		assert.equal((await s.json('PATCH', '/api/uploads/999/samples', { body: { edits: [] } })).status, 404);
	});

	test('следующий номер отчёта: показ, поправка, валидация', async () => {
		const year = Number(today.slice(0, 4));
		assert.deepEqual((await s.json('GET', '/api/counter')).body, { year, next: 34 });
		for (const bad of [{ year, next: 0 }, { year, next: 1.5 }, { year: 1999, next: 5 }, { next: 5 }, []]) {
			assert.equal((await s.json('PUT', '/api/counter', { body: bad })).status, 400, JSON.stringify(bad));
		}
		assert.deepEqual((await s.json('PUT', '/api/counter', { body: { year, next: 34 } })).body, { year, next: 34 });
	});

	test('значения пробы и 404 на чужие строки', async () => {
		const { body } = await s.json('GET', `/api/uploads/${first.id}/samples/9/values`);
		const sodium = body.values.find((v) => v.name === 'Натрий');
		assert.deepEqual([sodium.display, sodium.unit], ['9.87', 'г/л']);
		for (const row of ['5', '4', '999', 'abc', '0']) {
			assert.equal((await s.request('GET', `/api/uploads/${first.id}/samples/${row}/values`)).status, 404, row);
		}
	});

	test('PDF пробы: inline, имя по маркировке, без кэша', async () => {
		const res = await s.request('GET', `/api/uploads/${first.id}/samples/9/pdf`);
		assert.equal(res.status, 200);
		assert.equal(res.headers.get('content-type'), 'application/pdf');
		assert.equal(res.headers.get('cache-control'), 'no-store');
		assert.equal(res.headers.get('content-disposition'), `inline; filename="report.pdf"; filename*=UTF-8''${encodeURIComponent(`${today}_ДЗ_1М18.11.2026 Клиент 3.pdf`)}`);
		assert.equal(Buffer.from(await res.arrayBuffer()).subarray(0, 5).toString(), '%PDF-');
		const missing = await s.request('GET', `/api/uploads/${first.id}/samples/5/pdf`);
		assert.equal(missing.status, 404);
		assert.match(missing.headers.get('content-type'), /^text\/plain/);
	});

	let second;
	test('ZIP: файл на пробу, совпавшие маркировки получают (2)', async () => {
		const dup = await fixtureWith((sheet) => (sheet.getCell('A8').value = sheet.getCell('A7').value));
		second = (await s.upload(dup, 'Декабрь.xlsx')).body.upload;
		// по умолчанию в выгрузке ничего: общий PDF и ZIP — только после отметки
		assert.equal((await s.request('GET', `/api/uploads/${second.id}/zip`)).status, 409);
		// страница шлёт правку пробы целиком: поля как есть и отметку
		const fields = ['number', 'zakaz4ik', 'dateOtb', 'obem', 'comment', 'compareUpload', 'compareMark'];
		const all = (await s.json('GET', `/api/uploads/${second.id}/samples`)).body.samples;
		const edits = [...new Map(all.map((x) => [x.mark, { mark: x.mark, include: true, ...Object.fromEntries(fields.map((f) => [f, x[f]])) }])).values()];
		assert.equal((await s.json('PATCH', `/api/uploads/${second.id}/samples`, { body: { edits } })).status, 204);
		const res = await s.request('GET', `/api/uploads/${second.id}/zip`);
		assert.equal(res.status, 200);
		assert.equal(res.headers.get('content-type'), 'application/zip');
		assert.equal(res.headers.get('content-disposition'), `attachment; filename="reports.zip"; filename*=UTF-8''${encodeURIComponent(`${today}_ДЗ_Декабрь.zip`)}`);
		const names = Object.keys((await JSZip.loadAsync(Buffer.from(await res.arrayBuffer()))).files);
		assert.equal(names.length, 33);
		assert.ok(names.includes(`${today}_ДЗ_1М23.11.2026 Клиент 1.pdf`));
		assert.ok(names.includes(`${today}_ДЗ_1М23.11.2026 Клиент 1 (2).pdf`));
	});

	test('удаление пробы: только эта строка, без неё в выгрузках, возврат', async () => {
		const url = (row, action) => `/api/uploads/${second.id}/samples/${row}/${action}`;
		const mark = '1М23.11.2026 Клиент 1';
		for (const bad of [{}, { mark: 1 }, { mark: 'x'.repeat(501) }]) {
			assert.equal((await s.json('POST', url(8, 'delete'), { body: bad })).status, 400, JSON.stringify(bad).slice(0, 40));
		}
		assert.equal((await s.json('POST', `/api/uploads/999/samples/8/delete`, { body: { mark } })).status, 404);
		assert.equal((await s.json('POST', url('abc', 'delete'), { body: { mark } })).status, 404);
		assert.equal((await s.json('POST', url(8, 'delete'), { body: { mark }, headers: { Origin: 'https://evil.example' } })).status, 403);

		assert.deepEqual((await s.json('POST', url(8, 'delete'), { body: { mark } })).body, { sampleCount: 32 });
		const { body } = await s.json('GET', `/api/uploads/${second.id}/samples`);
		assert.deepEqual(body.samples.filter((x) => x.mark === mark).map((x) => [x.row, x.deleted]), [[7, false], [8, true]]);
		assert.equal(body.upload.sampleCount, 32);
		assert.equal((await s.json('GET', '/api/uploads')).body.uploads[0].sampleCount, 32);

		const values = await s.json('GET', `/api/uploads/${second.id}/samples/8/values`);
		assert.deepEqual([values.status, values.body.message], [404, 'Проба удалена. Верните её в списке удалённых']);
		const pdf = await s.request('GET', `/api/uploads/${second.id}/samples/8/pdf`);
		assert.deepEqual([pdf.status, await pdf.text()], [404, 'Проба удалена. Верните её в списке удалённых']);
		const zip = await s.request('GET', `/api/uploads/${second.id}/zip`);
		const names = Object.keys((await JSZip.loadAsync(Buffer.from(await zip.arrayBuffer()))).files);
		assert.equal(names.length, 32);
		assert.ok(!names.includes(`${today}_ДЗ_1М23.11.2026 Клиент 1 (2).pdf`));

		// маркировка не та, что в строке, — проба не скрыта
		assert.deepEqual((await s.json('POST', url(9, 'delete'), { body: { mark: 'чужая' } })).body, { sampleCount: 32 });
		assert.deepEqual((await s.json('POST', url(9, 'restore'), { body: { mark: 'чужая' } })).body, { sampleCount: 32 });
		assert.deepEqual((await s.json('POST', url(8, 'restore'), { body: { mark } })).body, { sampleCount: 33 });
		assert.equal((await s.json('GET', `/api/uploads/${second.id}/samples/8/values`)).status, 200);
	});

	test('смена строки-шаблона пересчитывает число проб текущей загрузки', async () => {
		const { body: settings } = await s.json('GET', '/api/settings');
		const save = (markRow, commonRev) => s.json('PUT', '/api/settings', { body: { common: { ...settings.common, markRow }, commonRev } });
		const saved = await save('38', settings.commonRev);
		assert.equal(saved.status, 200);
		assert.equal((await s.json('GET', '/api/uploads')).body.uploads[0].sampleCount, 1);
		await save('4', saved.body.commonRev);
		assert.equal((await s.json('GET', '/api/uploads')).body.uploads[0].sampleCount, 33);
	});

	test('правки переходят в следующую загрузку, у предыдущей — снимок настроек', async () => {
		const samples = (await s.json('GET', `/api/uploads/${second.id}/samples`)).body.samples;
		const carried = samples.find((x) => x.row === 9);
		assert.deepEqual([carried.zakaz4ik, carried.number], ['Иванов', `003-${yy}`]);
		assert.deepEqual(samples.slice(0, 2).map((x) => x.number), [`001-${yy}`, `001-${yy}`]);
		assert.equal(samples.at(-1).number, `033-${yy}`);

		const { body: settings } = await s.json('GET', '/api/settings');
		await s.json('PUT', '/api/settings', { body: { common: { ...settings.common, pribor: 'Новый прибор' }, commonRev: settings.commonRev } });

		const archive = (await s.json('GET', `/api/uploads/${first.id}/samples`)).body;
		assert.deepEqual([archive.upload.current, archive.upload.hasSnapshot, archive.settingsMode, archive.snapshotCommon.pribor], [false, true, 'snapshot', 'ICP-MS']);
		const asCurrent = (await s.json('GET', `/api/uploads/${first.id}/samples?settings=current`)).body;
		assert.deepEqual([asCurrent.settingsMode, asCurrent.snapshotCommon], ['current', null]);
		assert.equal((await s.json('GET', `/api/uploads/${second.id}/samples?settings=snapshot`)).body.settingsMode, 'live');
	});

	test('сравнение с прошлым анализом: значения «ранее», PDF; удалённая загрузка — без сравнения', async () => {
		const mark = '1М18.11.2026 Клиент 3';
		const url = `/api/uploads/${second.id}/samples`;
		await s.json('PATCH', url, { body: { edits: [{ mark, comment: 'Снизить калий', compareUpload: String(first.id), compareMark: mark }] } });
		const sample = (await s.json('GET', url)).body.samples.find((x) => x.row === 9);
		assert.deepEqual([sample.comment, sample.compareUpload, sample.compareMark], ['Снизить калий', String(first.id), mark]);
		const { body } = await s.json('GET', `${url}/9/values`);
		assert.deepEqual(body.previous, { uploadId: first.id, mark, number: `003-${yy}`, dateOtb: '18.11.2026' });
		assert.equal(body.compareMissing, false);
		const sodium = body.values.find((v) => v.name === 'Натрий');
		assert.deepEqual(sodium.previous, { display: '9.87', status: sodium.status });
		const pdf = await s.request('GET', `${url}/9/pdf`);
		assert.equal(pdf.status, 200);

		await s.json('PATCH', url, { body: { edits: [{ mark, compareUpload: '999', compareMark: mark }] } });
		const missing = (await s.json('GET', `${url}/9/values`)).body;
		assert.deepEqual([missing.previous, missing.compareMissing], [null, true]);
		assert.equal((await s.request('GET', `${url}/9/pdf`)).status, 200);
		await s.json('PATCH', url, { body: { edits: [{ mark, compareUpload: '', compareMark: '' }] } });
	});

	test('общие поля архива правятся только у него, устаревшая правка — 409', async () => {
		const url = `/api/uploads/${first.id}/common`;
		const before = (await s.json('GET', `/api/uploads/${first.id}/samples`)).body;
		assert.equal(before.snapshotRev, 0);
		const { body: settings } = await s.json('GET', '/api/settings');

		const saved = await s.json('PUT', url, { body: { common: { date: '25.11.2026', dataAnalize: '21.11.2026', pribor: 'Архивный' }, rev: 0 } });
		assert.deepEqual(saved, { status: 200, body: { rev: 1 } });
		const after = (await s.json('GET', `/api/uploads/${first.id}/samples`)).body;
		assert.deepEqual([after.snapshotRev, after.snapshotCommon.date, after.snapshotCommon.pribor, after.snapshotCommon.markRow], [1, '25.11.2026', 'Архивный', before.snapshotCommon.markRow]);
		assert.equal((await s.json('GET', `/api/uploads/${first.id}/samples?settings=current`)).body.snapshotRev, null);
		assert.deepEqual((await s.json('GET', '/api/settings')).body.common, settings.common);
		assert.equal((await s.request('GET', `/api/uploads/${first.id}/samples/${after.samples[0].row}/pdf`)).status, 200);

		const stale = await s.json('PUT', url, { body: { common: { pribor: 'Другой' }, rev: 0 } });
		assert.deepEqual(stale, { status: 409, body: { message: 'Общие поля этой загрузки изменили в другой вкладке. Обновите страницу, чтобы увидеть их', conflict: 'archiveCommon' } });
		assert.equal((await s.json('GET', `/api/uploads/${first.id}/samples`)).body.snapshotCommon.pribor, 'Архивный');

		const current = await s.json('PUT', `/api/uploads/${second.id}/common`, { body: { common: { pribor: 'x' }, rev: 0 } });
		assert.deepEqual([current.status, current.body.conflict], [409, 'current']);
		assert.equal((await s.json('PUT', '/api/uploads/999/common', { body: { common: {}, rev: 0 } })).status, 404);
		for (const body of [{ rev: 1 }, { common: [], rev: 1 }, { common: {}, rev: 1.5 }, { common: {}, rev: -1 }, ['x']]) {
			assert.equal((await s.json('PUT', url, { body })).status, 400, JSON.stringify(body));
		}
	});

	test('общий PDF; ни одной отмеченной пробы — 409', async () => {
		const all = await s.request('GET', `/api/uploads/${second.id}/pdf`);
		assert.equal(all.status, 200);
		assert.equal(all.headers.get('content-disposition'), `inline; filename="reports.pdf"; filename*=UTF-8''${encodeURIComponent(`${today}_ДЗ_Декабрь.pdf`)}`);
		const samples = (await s.json('GET', `/api/uploads/${first.id}/samples`)).body.samples;
		await s.json('PATCH', `/api/uploads/${first.id}/samples`, { body: { edits: samples.map((x) => ({ mark: x.mark, include: false })) } });
		for (const kind of ['pdf', 'zip']) {
			const res = await s.request('GET', `/api/uploads/${first.id}/${kind}`);
			assert.equal(res.status, 409, kind);
			assert.equal(await res.text(), 'Ни одна проба не отмечена для общего PDF и ZIP.');
		}
	});

	test('вторая выгрузка во время первой — 503, /healthz отвечает', async () => {
		const zip = s.request('GET', `/api/uploads/${second.id}/zip`);
		await new Promise((r) => setTimeout(r, 300));
		const busy = await s.request('GET', `/api/uploads/${second.id}/pdf`);
		assert.equal(busy.status, 503);
		assert.match(await busy.text(), /собираются другие отчёты/);
		const started = Date.now();
		assert.equal((await s.request('GET', '/healthz', { root: true })).status, 200);
		assert.ok(Date.now() - started < 1000, '/healthz не ждёт сборку');
		assert.equal((await zip).status, 200);
	});

	test('история: текущую не удалить, архивную — можно, потом 404', async () => {
		const list = (await s.json('GET', '/api/uploads')).body;
		assert.deepEqual(list.uploads.map((u) => u.id), [second.id, first.id]);
		assert.deepEqual([list.keepDays, list.keepMb], [365, 50]);
		const current = await s.json('DELETE', `/api/uploads/${second.id}`);
		assert.deepEqual([current.status, current.body.message], [409, 'Последнюю загрузку удалить нельзя']);
		assert.equal((await s.json('DELETE', `/api/uploads/${first.id}`)).status, 204);
		assert.equal((await s.json('DELETE', `/api/uploads/${first.id}`)).status, 404);
		assert.equal((await s.json('DELETE', '/api/uploads/abc')).status, 404);
		const gone = await s.json('GET', `/api/uploads/${first.id}/samples`);
		assert.equal(gone.status, 404);
		assert.match(gone.body.message, /Загрузка удалена/);
		assert.equal((await s.request('GET', `/api/uploads/${first.id}/pdf`)).status, 404);
	});

	test('«выйти» завершает только эту сессию', async () => {
		const res = await s.request('POST', '/api/login', { body: { user: USER, password: PASSWORD }, auth: false });
		const phone = (res.headers.get('set-cookie') || '').split(';')[0];
		const settingsWith = async (cookie) => (await s.request('GET', '/api/settings', { auth: false, headers: { cookie } })).status;

		assert.equal((await s.request('POST', '/api/logout')).status, 204);
		assert.equal((await s.json('GET', '/api/settings')).status, 401);
		assert.equal(await settingsWith(phone), 200);
		assert.equal((await s.request('POST', '/api/logout')).status, 204);
	});
});

describe('сервер: запуск, перенос данных, автоочистка', () => {
	test('без обязательных переменных не стартует', async () => {
		const child = spawn(process.execPath, ['server.js'], { cwd: root, env: { PATH: process.env.PATH, SESSION_SECRET: 'short' }, stdio: 'pipe' });
		let err = '';
		child.stderr.on('data', (d) => (err += d));
		const code = await new Promise((r) => child.on('exit', r));
		assert.equal(code, 1);
		assert.match(err, /Нужны APP_USER, APP_PASSWORD и SESSION_SECRET/);
	});

	test('битые данные 2.0.0 — не стартует и не создаёт базу', async () => {
		const dataDir = tempDir();
		fs.writeFileSync(path.join(dataDir, 'dia.json'), '[{');
		const child = runServer(dataDir, await freePort());
		let err = '';
		child.stderr.on('data', (d) => (err += d));
		const code = await new Promise((r) => child.on('exit', r));
		assert.equal(code, 1);
		assert.match(err, /Хранилище недоступно: .*dia\.json/);
		assert.ok(!fs.existsSync(path.join(dataDir, 'plazma.db')));
		fs.rmSync(dataDir, { recursive: true, force: true });
	});

	test('загрузка со сдвинутыми столбцами предупреждает', async () => {
		const s = await startServer();
		try {
			await s.login();
			assert.deepEqual((await s.upload()).body.labelChanges, []);
			const shifted = await fixtureWith((sheet) => {
				sheet.getCell('E1').value = 'Mg';
				sheet.getCell('BN1').value = 'нитрат';
			});
			const res = await s.upload(shifted);
			assert.equal(res.status, 201);
			assert.deepEqual(res.body.labelChanges, [{ column: 'Results!E', name: 'Натрий', before: 'Na', after: 'Mg' }]);
		} finally {
			await s.stop();
			fs.rmSync(s.dataDir, { recursive: true, force: true });
		}
	});

	test('данные 2.0.0 переносятся при первом старте', async () => {
		const dataDir = tempDir();
		const dia = require('../defaults/dia.json').slice(0, 10);
		fs.writeFileSync(path.join(dataDir, 'dia.json'), JSON.stringify(dia));
		fs.writeFileSync(path.join(dataDir, 'rep.json'), JSON.stringify({ number: '239-26', date: '02.12.2026', pribor: 'Agilent', markPage: 'Results', markCol: 'A', markRow: '4' }));
		fs.writeFileSync(path.join(dataDir, 'upload.xlsx'), fixture);
		fs.writeFileSync(path.join(dataDir, 'upload.json'), JSON.stringify({ name: 'Старый.xlsx', uploadedAt: '2026-11-20T10:00:00.000Z' }));
		const s = await startServer({ dataDir });
		try {
			await s.login();
			const settings = (await s.json('GET', '/api/settings')).body;
			assert.deepEqual([settings.elements.length, settings.common.pribor], [10, 'Agilent']);
			const uploads = (await s.json('GET', '/api/uploads')).body.uploads;
			assert.deepEqual(uploads.map((u) => [u.name, u.uploadedAt]), [['Старый.xlsx', '2026-11-20T10:00:00.000Z']]);
			const { samples } = (await s.json('GET', `/api/uploads/${uploads[0].id}/samples`)).body;
			assert.deepEqual([samples.length, samples[0].number, samples.at(-1).number], [33, '240-26', '272-26']);
		} finally {
			await s.stop();
			fs.rmSync(dataDir, { recursive: true, force: true });
		}
	});

	test('автоочистка по HISTORY_KEEP_MB после загрузки', async () => {
		const s = await startServer({ env: { HISTORY_KEEP_MB: '0' } });
		try {
			await s.login();
			const a = (await s.upload()).body;
			const b = (await s.upload()).body;
			assert.deepEqual([a.removed, b.removed], [0, 1]);
			const list = (await s.json('GET', '/api/uploads')).body;
			assert.deepEqual([list.keepMb, list.uploads.map((u) => u.id)], [0, [b.upload.id]]);
		} finally {
			await s.stop();
			fs.rmSync(s.dataDir, { recursive: true, force: true });
		}
	});
});

describe('сервер: первый номер при загрузке и перенумерация', () => {
	let s;
	before(async () => {
		s = await startServer();
		await s.login();
	});
	after(async () => {
		await s.stop();
		fs.rmSync(s.dataDir, { recursive: true, force: true });
	});
	const year = Number(today.slice(0, 4));
	const numbered = (n) => `${String(n).padStart(3, '0')}-${yy}`;
	const uploadFrom = (first) => s.json('POST', '/api/uploads', {
		body: fixture, headers: { 'Content-Type': XLSX, 'X-File-Name': 'a.xlsx', 'X-First-Number': String(first) },
	});
	const samplesOf = async (id) => (await s.json('GET', `/api/uploads/${id}/samples`)).body.samples;
	let archive, current;

	test('первый номер: новые пробы с него, неверный — 400 без загрузки', async () => {
		for (const bad of ['abc', '0', '100000', '1.5', '']) {
			const res = await uploadFrom(bad);
			assert.deepEqual([res.status, res.body.message], [400, 'Номер отчёта — целое число от 1 до 99999'], bad);
		}
		assert.deepEqual((await s.json('GET', '/api/uploads')).body.uploads, []);

		archive = (await uploadFrom(250)).body.upload;
		const samples = await samplesOf(archive.id);
		const marks = [...new Set(samples.map((x) => x.mark))];
		assert.equal(samples[0].number, numbered(250));
		assert.equal(samples.find((x) => x.mark === marks.at(-1)).number, numbered(250 + marks.length - 1));
		assert.deepEqual((await s.json('GET', '/api/counter')).body, { year, next: 250 + marks.length });

		// те же маркировки сохраняют номера, счёт ставится на первый номер
		current = (await uploadFrom(500)).body.upload;
		assert.deepEqual((await samplesOf(current.id)).map((x) => x.number), samples.map((x) => x.number));
		assert.deepEqual((await s.json('GET', '/api/counter')).body, { year, next: 500 });
	});

	test('перенумерация текущей: подряд, ручной номер заменён, удалённая номер не занимает', async () => {
		const url = `/api/uploads/${current.id}/renumber`;
		const before = await samplesOf(current.id);
		const removed = before[2], manual = before[3];
		await s.json('POST', `/api/uploads/${current.id}/samples/${removed.row}/delete`, { body: { mark: removed.mark } });
		await s.json('PATCH', `/api/uploads/${current.id}/samples`, { body: { edits: [{ mark: manual.mark, number: '999-99' }] } });

		const marks = [...new Set(before.filter((x) => x.row !== removed.row).map((x) => x.mark))];
		const res = await s.json('POST', url, { body: { first: 240 } });
		assert.deepEqual(res, { status: 200, body: { first: 240, last: 240 + marks.length - 1, next: 240 + marks.length } });
		const after = await samplesOf(current.id);
		const live = after.filter((x) => !x.deleted);
		assert.deepEqual(live.map((x) => x.number), live.map((x) => numbered(240 + marks.indexOf(x.mark))));
		assert.equal(after.find((x) => x.row === manual.row).number, numbered(240 + marks.indexOf(manual.mark)));
		assert.equal(after.find((x) => x.row === removed.row).number, removed.number);
		assert.deepEqual((await s.json('GET', '/api/counter')).body, { year, next: 240 + marks.length });
		assert.equal((await samplesOf(archive.id))[0].number, numbered(250));

		// возвращённая проба не может забрать номер, который перенумерация отдала другой
		// номер удалённой пробы перенумерация уже отдала другой — иначе проверять нечего
		assert.ok(live.some((x) => x.number === removed.number));
		await s.json('POST', `/api/uploads/${current.id}/samples/${removed.row}/restore`, { body: { mark: removed.mark } });
		const back = (await samplesOf(current.id)).find((x) => x.row === removed.row);
		assert.equal(back.number, numbered(240 + marks.length));
		assert.equal(new Set((await samplesOf(current.id)).map((x) => x.number)).size, marks.length + 1);

		const issued = (await s.json('GET', `/api/numbers/taken?year=${year}&from=250&to=99999`)).body;
		assert.equal(issued.taken[0].number, numbered(250));
		assert.ok(issued.count > 0);
		// 240…249 — только у самой текущей загрузки (архив начинается с 250): без неё повторов нет
		assert.equal((await s.json('GET', `/api/numbers/taken?year=${year}&from=240&to=249`)).body.count, 10);
		assert.equal((await s.json('GET', `/api/numbers/taken?year=${year}&from=240&to=249&exclude=${current.id}`)).body.count, 0);
		for (const q of ['year=1999&from=1&to=2', `year=${year}&from=5&to=1`, `year=${year}&from=0&to=1`, `year=${year}&from=1`, `year=${year}&from=1&to=2&exclude=x`]) {
			assert.equal((await s.json('GET', '/api/numbers/taken?' + q)).status, 400, q);
		}
		assert.equal((await s.json('POST', `/api/uploads/${archive.id}/renumber`, { body: { first: 1 } })).body.message, 'Перенумеровать можно только текущую загрузку');
		assert.equal((await s.json('POST', `/api/uploads/${archive.id}/renumber`, { body: { first: 1 } })).status, 409);
		assert.equal((await s.json('POST', '/api/uploads/999/renumber', { body: { first: 1 } })).status, 404);
		for (const body of [{ first: 0 }, { first: 'x' }, { first: 1.5 }, { first: 100000 }, []]) {
			assert.equal((await s.json('POST', url, { body })).status, 400, JSON.stringify(body));
		}
	});
});
