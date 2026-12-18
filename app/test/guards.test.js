// Проверки, которые падают при поломке того, что уходит клиенту, и защиты: прошлая загрузка печатается
// со своими порогами и полями, номера, проверка источника, cookie, лимиты. Каждый блок — свой сервер,
// чтобы правки общих настроек не влияли на другие тесты.

const { describe, test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');
const JSZip = require('jszip');
const { fixture, XLSX, tempDir, startServer, fixtureWith } = require('./helpers/server');
const { openStore } = require('../lib/db');

const defaultsDir = path.join(__dirname, '..', 'defaults');
const pdfSpy = path.join(__dirname, 'helpers', 'pdf-spy.js');
const EDIT_FIELDS = ['number', 'zakaz4ik', 'dateOtb', 'obem', 'comment', 'compareUpload', 'compareMark'];

const serverFor = (t, opts) => {
	let s;
	before(async () => {
		s = await startServer(opts);
		await s.login();
	});
	after(async () => {
		await s.stop();
		fs.chmodSync(s.dataDir, 0o700);
		fs.rmSync(s.dataDir, { recursive: true, force: true });
	});
	return () => s;
};
const samplesOf = async (s, id, query = '') => (await s.json('GET', `/api/uploads/${id}/samples${query}`)).body;
const setElement = async (s, name, over) => {
	const { body: settings } = await s.json('GET', '/api/settings');
	const elements = settings.elements.map((e) => (e.name === name ? { ...e, ...over } : e));
	assert.equal((await s.json('PUT', '/api/settings', { body: { elements, elementsRev: settings.elementsRev } })).status, 200);
};
const setCommon = async (s, over) => {
	const { body: settings } = await s.json('GET', '/api/settings');
	assert.equal((await s.json('PUT', '/api/settings', { body: { common: { ...settings.common, ...over }, commonRev: settings.commonRev } })).status, 200);
};
// страница шлёт правку пробы целиком; mark → поля поверх текущих
const patchSamples = async (s, id, changes) => {
	const samples = (await samplesOf(s, id)).samples;
	const edits = Object.entries(changes).map(([mark, over]) => {
		const x = samples.find((y) => y.mark === mark);
		return { mark, include: x.include, ...Object.fromEntries(EDIT_FIELDS.map((f) => [f, x[f]])), ...over };
	});
	assert.equal((await s.json('PATCH', `/api/uploads/${id}/samples`, { body: { edits } })).status, 204);
};
const selectAll = async (s, id) => {
	const marks = [...new Set((await samplesOf(s, id)).samples.map((x) => x.mark))];
	await patchSamples(s, id, Object.fromEntries(marks.map((m) => [m, { include: true }])));
};
const sodium = (values) => values.find((v) => v.name === 'Натрий');

describe('прошлая загрузка: свои пороги, свои общие поля, сравнение с ней', () => {
	const server = serverFor(null, { env: { NODE_OPTIONS: `--require ${pdfSpy}` } });
	let archive, current, mark;
	const pdfText = () => fs.readFileSync(path.join(server().dataDir, 'pdf-text.log'), 'utf8');

	test('пороги прошлой загрузки замораживаются, «текущие» — живые', async () => {
		const s = server();
		// у прошлой загрузки натрий 20 г/л (E9 × 0.001), норма тогда была до 25
		await setElement(s, 'Натрий', { max: '25' });
		archive = (await s.upload(await fixtureWith((sheet) => (sheet.getCell('E9').value = 20000)), 'Прошлая.xlsx')).body.upload;
		current = (await s.upload(fixture, 'Новая.xlsx')).body.upload;
		await setElement(s, 'Натрий', { max: '12' });
		mark = (await samplesOf(s, archive.id)).samples.find((x) => x.row === 9).mark;

		const snapshot = (await s.json('GET', `/api/uploads/${archive.id}/samples/9/values`)).body;
		assert.deepEqual([sodium(snapshot.values).display, sodium(snapshot.values).status], ['20', 'ok']);
		const live = (await s.json('GET', `/api/uploads/${archive.id}/samples/9/values?settings=current`)).body;
		assert.equal(sodium(live.values).status, 'high');
	});

	test('«ранее» в сравнении — из прошлого файла и с его порогами', async () => {
		const s = server();
		await patchSamples(s, current.id, { [mark]: { compareUpload: String(archive.id), compareMark: mark } });
		const { body } = await s.json('GET', `/api/uploads/${current.id}/samples/9/values`);
		assert.deepEqual(body.previous && [body.previous.uploadId, body.previous.mark], [archive.id, mark]);
		const na = sodium(body.values);
		assert.notEqual(na.display, '20');
		assert.deepEqual(na.previous, { display: '20', status: 'ok' });
	});

	test('сравнение с самим собой и с пропавшей пробой — без сравнения', async () => {
		const s = server();
		await patchSamples(s, current.id, { [mark]: { compareUpload: String(current.id), compareMark: mark } });
		const self = (await s.json('GET', `/api/uploads/${current.id}/samples/9/values`)).body;
		assert.deepEqual([self.previous, sodium(self.values).previous ?? null], [null, null]);
		await patchSamples(s, current.id, { [mark]: { compareUpload: String(archive.id), compareMark: 'нет такой пробы' } });
		const missing = (await s.json('GET', `/api/uploads/${current.id}/samples/9/values`)).body;
		assert.deepEqual([missing.previous, missing.compareMissing], [null, true]);
		await patchSamples(s, current.id, { [mark]: { compareUpload: '', compareMark: '' } });
	});

	test('PDF и ZIP прошлой загрузки — с её датой и прибором, не с текущими', async () => {
		const s = server();
		await setCommon(s, { pribor: 'Живой прибор', date: '01.12.2026' });
		const rev = (await samplesOf(s, archive.id)).snapshotRev;
		assert.equal((await s.json('PUT', `/api/uploads/${archive.id}/common`, { body: { common: { date: '25.11.2026', dataAnalize: '21.11.2026', pribor: 'Архивный' }, rev } })).status, 200);

		fs.rmSync(path.join(s.dataDir, 'pdf-text.log'), { force: true });
		assert.equal((await s.request('GET', `/api/uploads/${archive.id}/samples/9/pdf`)).status, 200);
		assert.match(pdfText(), /^Архивный$/m);
		assert.match(pdfText(), /^25\.11\.2026$/m);
		assert.doesNotMatch(pdfText(), /Живой прибор/);

		await selectAll(s, archive.id);
		fs.rmSync(path.join(s.dataDir, 'pdf-text.log'), { force: true });
		assert.equal((await s.request('GET', `/api/uploads/${archive.id}/zip`)).status, 200);
		assert.match(pdfText(), /^Архивный$/m);
		assert.doesNotMatch(pdfText(), /Живой прибор/);

		// текущая загрузка печатает живые поля
		fs.rmSync(path.join(s.dataDir, 'pdf-text.log'), { force: true });
		assert.equal((await s.request('GET', `/api/uploads/${current.id}/samples/9/pdf`)).status, 200);
		assert.match(pdfText(), /^Живой прибор$/m);
	});

	test('число проб прошлой загрузки считается по её снимку', async () => {
		const s = server();
		const before = (await s.json('GET', '/api/uploads')).body.uploads.find((u) => u.id === archive.id).sampleCount;
		assert.ok(before > 0);
		await setCommon(s, { markPage: 'Нет такого листа' });
		await samplesOf(s, archive.id, '?settings=current');
		assert.equal((await s.json('GET', '/api/uploads')).body.uploads.find((u) => u.id === archive.id).sampleCount, before);
		await setCommon(s, { markPage: 'Results' });
	});
});

describe('номера: прошлая загрузка не нумеруется, год из даты отчёта, возврат в прошлой загрузке', () => {
	const server = serverFor();
	const db = () => new DatabaseSync(path.join(server().dataDir, 'plazma.db'));

	test('прошлая загрузка без номеров их не получает и счёт не двигает', async () => {
		const s = server();
		const archive = (await s.upload(fixture, 'a.xlsx')).body.upload;
		await s.upload(await fixtureWith((sheet) => (sheet.getCell('A7').value = '1М1.12.2026 Новый')), 'b.xlsx');
		const conn = db();
		conn.prepare('DELETE FROM sample_numbers WHERE upload_id = ?').run(archive.id);
		conn.close();
		const counter = (await s.json('GET', '/api/counter')).body;
		const samples = (await samplesOf(s, archive.id)).samples;
		assert.ok(samples.every((x) => x.number === ''));
		assert.deepEqual((await s.json('GET', '/api/counter')).body, counter);
	});

	test('год счёта и номеров — из даты отчёта', async () => {
		const s = server();
		await setCommon(s, { date: '28.11.2025' });
		assert.equal((await s.json('GET', '/api/counter')).body.year, 2025);
		const fresh = (await s.upload(await fixtureWith((sheet) => (sheet.getCell('A7').value = '1М1.12.2025 Год')), 'c.xlsx')).body.upload;
		const sample = (await samplesOf(s, fresh.id)).samples.find((x) => x.mark === '1М1.12.2025 Год');
		assert.match(sample.number, /^\d{3}-25$/);
		await setCommon(s, { date: '' });
	});

	test('возврат пробы в прошлой загрузке не снимает её номер, даже если он совпал с чужим', async () => {
		const s = server();
		const uploads = (await s.json('GET', '/api/uploads')).body.uploads;
		const archive = uploads.find((u) => !u.current && u.sampleCount);
		const samples = (await samplesOf(s, archive.id)).samples.filter((x) => x.number);
		const [victim, other] = [samples[2], samples[3]];
		await s.json('POST', `/api/uploads/${archive.id}/samples/${victim.row}/delete`, { body: { mark: victim.mark } });
		const conn = db();
		conn.prepare('UPDATE sample_numbers SET number = ? WHERE upload_id = ? AND mark = ?').run(victim.number, archive.id, other.mark);
		conn.close();
		await s.json('POST', `/api/uploads/${archive.id}/samples/${victim.row}/restore`, { body: { mark: victim.mark } });
		assert.equal((await samplesOf(s, archive.id)).samples.find((x) => x.row === victim.row).number, victim.number);
	});

	test('возвращённая проба сохраняет правки и отметку для выгрузки', async () => {
		const s = server();
		const current = (await s.json('GET', '/api/uploads')).body.uploads.find((u) => u.current);
		const sample = (await samplesOf(s, current.id)).samples[4];
		await patchSamples(s, current.id, { [sample.mark]: { include: true, obem: '120' } });
		await s.json('POST', `/api/uploads/${current.id}/samples/${sample.row}/delete`, { body: { mark: sample.mark } });
		await s.json('POST', `/api/uploads/${current.id}/samples/${sample.row}/restore`, { body: { mark: sample.mark } });
		const back = (await samplesOf(s, current.id)).samples.find((x) => x.row === sample.row);
		assert.deepEqual([back.include, back.obem, back.deleted], [true, '120', false]);
	});
});

describe('защита: источник запроса, cookie, лимиты', () => {
	const server = serverFor();

	test('изменяющие запросы с чужого сайта — 403 для всех методов', async () => {
		const s = server();
		const upload = (await s.upload(fixture, 'a.xlsx')).body.upload;
		await s.upload(fixture, 'b.xlsx');
		const evil = { Origin: 'https://evil.example' };
		for (const [method, url, body] of [
			['DELETE', `/api/uploads/${upload.id}`],
			['PATCH', `/api/uploads/${upload.id}/samples`, { edits: [] }],
			['PUT', `/api/uploads/${upload.id}/common`, { common: {}, rev: 0 }],
			['POST', `/api/uploads/${upload.id + 1}/renumber`, { first: 5 }],
			['PUT', '/api/counter', { year: 2026, next: 5 }],
		]) assert.equal((await s.json(method, url, { body, headers: evil })).status, 403, `${method} ${url}`);
		assert.equal((await s.json('GET', '/api/uploads')).body.uploads.length, 2);
	});

	test('выход стирает cookie в ответе', async () => {
		const s = server();
		const res = await s.request('POST', '/api/logout');
		assert.equal(res.status, 204);
		assert.match(res.headers.get('set-cookie') || '', /plazma_session=;.*Max-Age=0/);
		await s.login();
	});

	test('Excel больше 50 МБ после распаковки из нескольких частей — 400', async () => {
		const s = server();
		const zip = await JSZip.loadAsync(fixture);
		// каждая часть меньше лимита на часть, вместе — больше общего
		zip.file('xl/media/a.bin', Buffer.alloc(26 * 1024 * 1024));
		zip.file('xl/media/b.bin', Buffer.alloc(26 * 1024 * 1024));
		const big = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
		const res = await s.json('POST', '/api/uploads', { body: big, headers: { 'Content-Type': XLSX, 'X-File-Name': 'big.xlsx' } });
		assert.equal(res.status, 400);
	});

	test('слишком большой JSON — 413; битое имя файла — upload.xlsx', async () => {
		const s = server();
		const { body: settings } = await s.json('GET', '/api/settings');
		const huge = { common: { ...settings.common, pribor: 'x'.repeat(1.2 * 1024 * 1024) }, commonRev: settings.commonRev };
		assert.equal((await s.json('PUT', '/api/settings', { body: huge })).status, 413);
		assert.equal((await s.json('POST', '/api/login', { body: { user: 'x'.repeat(20000), password: 'y' }, auth: false })).status, 413);
		const res = await s.json('POST', '/api/uploads', { body: fixture, headers: { 'Content-Type': XLSX, 'X-File-Name': '%E0' } });
		assert.deepEqual([res.status, res.body.upload.name], [201, 'upload.xlsx']);
	});

	test('маркировка длиннее 500 символов в правках — 400; имена в ZIP без / и :', async () => {
		const s = server();
		const upload = (await s.upload(await fixtureWith((sheet) => (sheet.getCell('A7').value = '1М1.12.2026 A/B:C')), 'names.xlsx')).body.upload;
		assert.equal((await s.json('PATCH', `/api/uploads/${upload.id}/samples`, { body: { edits: [{ mark: 'x'.repeat(501) }] } })).status, 400);
		await patchSamples(s, upload.id, { '1М1.12.2026 A/B:C': { include: true } });
		const zip = await s.request('GET', `/api/uploads/${upload.id}/zip`);
		const names = Object.keys((await JSZip.loadAsync(Buffer.from(await zip.arrayBuffer()))).files);
		assert.equal(names.length, 1);
		assert.match(names[0], /A_B_C\.pdf$/);
		assert.doesNotMatch(names[0], /[\\/:]/);
	});

	test('/healthz — 503, если в папку данных нельзя писать', async () => {
		const s = server();
		fs.chmodSync(s.dataDir, 0o500);
		try {
			const res = await s.request('GET', '/healthz', { root: true });
			assert.deepEqual([res.status, await res.text()], [503, 'data unavailable']);
		} finally {
			fs.chmodSync(s.dataDir, 0o700);
		}
		assert.equal((await s.request('GET', '/healthz', { root: true })).status, 200);
	});

	test('/healthz/backup — 503 без свежего бэкапа, проверки восстановления и проверки репозитория, иначе ok', async () => {
		const s = server();
		const write = (kind, value) => fs.writeFileSync(path.join(s.dataDir, kind + '-ok'), value + '\n');
		const check = async () => {
			const res = await s.request('GET', '/healthz/backup', { root: true });
			return [res.status, await res.text()];
		};
		const ago = (h) => new Date(Date.now() - h * 3600e3).toISOString();
		try {
			assert.deepEqual(await check(), [503, 'stale: backup, restore, check']);
			write('backup', ago(1));
			write('restore', ago(24 * 10));
			assert.deepEqual(await check(), [503, 'stale: check']);
			write('check', ago(24 * 3));
			assert.deepEqual(await check(), [200, 'ok']);
			write('backup', ago(27));
			assert.deepEqual(await check(), [503, 'stale: backup']);
			write('backup', ago(1));
			write('restore', ago(24 * 33));
			assert.deepEqual(await check(), [503, 'stale: restore']);
			write('restore', ago(24 * 31));
			assert.deepEqual(await check(), [200, 'ok']);
			write('restore', 'вчера');
			assert.deepEqual(await check(), [503, 'stale: restore']);
			write('restore', ago(24 * 10));
			write('check', ago(24 * 9));
			assert.deepEqual(await check(), [503, 'stale: check']);
			write('check', ago(-2));
			assert.deepEqual(await check(), [503, 'stale: check']);
			write('check', ago(-0.5));
			assert.deepEqual(await check(), [200, 'ok']);
		} finally {
			for (const kind of ['backup', 'restore', 'check']) fs.rmSync(path.join(s.dataDir, kind + '-ok'), { force: true });
		}
	});
});

describe('боевой режим: адрес сайта и cookie', () => {
	const server = serverFor(null, { env: { PUBLIC_ORIGIN: 'https://plazma.example', COOKIE_SECURE: 'true' } });

	test('свой адрес пропускается, тот же хост без PUBLIC_ORIGIN — нет', async () => {
		const s = server();
		const { body: counter } = await s.json('GET', '/api/counter');
		const put = (origin) => s.json('PUT', '/api/counter', { body: counter, headers: { Origin: origin } });
		assert.equal((await put('https://plazma.example')).status, 200);
		assert.equal((await put(s.base)).status, 403);
	});

	test('cookie с Secure и именем __Host-', async () => {
		const s = server();
		const res = await s.login();
		assert.match(res.headers.get('set-cookie'), /^__Host-plazma_session=.+; HttpOnly; SameSite=Strict; Secure/);
	});
});

describe('старт сервера: автоочистка истории', () => {
	test('загрузки старше срока удаляются при старте, текущая остаётся', async () => {
		const dataDir = tempDir();
		const store = openStore({ dataDir, defaultsDir });
		const old = store.addUpload({ name: 'old.xlsx', xlsx: fixture });
		store.addUpload({ name: 'new.xlsx', xlsx: fixture });
		store.db.prepare('UPDATE uploads SET uploaded_at = ? WHERE id = ?').run('2020-01-01T00:00:00.000Z', old.id);
		store.close();
		const s = await startServer({ dataDir, env: { HISTORY_KEEP_DAYS: '30' } });
		try {
			await s.login();
			assert.deepEqual((await s.json('GET', '/api/uploads')).body.uploads.map((u) => u.name), ['new.xlsx']);
		} finally {
			await s.stop();
			fs.rmSync(dataDir, { recursive: true, force: true });
		}
	});
});
