// Помощники интеграционных тестов: настоящий server.js на временной папке данных и свободном порту.

const { spawn } = require('child_process');
const fs = require('fs');
const net = require('net');
const os = require('os');
const path = require('path');
const ExcelJS = require('exceljs');

const root = path.join(__dirname, '..', '..');
const fixture = fs.readFileSync(path.join(__dirname, '..', 'fixtures', 'results.xlsx'));
const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const USER = 'lab', PASSWORD = 'pw-test';
// Тесты вокруг полуночи по Москве могут разойтись с сервером на день — это не баг имени
const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Europe/Moscow' }).replaceAll('-', '_');
// Номера отчётов без даты отчёта в настройках — текущего года по Москве
const yy = today.slice(2, 4);
// приложение морской воды живёт под /sea; request с { root: true } ходит от корня сайта
const APP = '/sea';

const freePort = () => new Promise((resolve) => {
	const srv = net.createServer().listen(0, '127.0.0.1', () => {
		const { port } = srv.address();
		srv.close(() => resolve(port));
	});
});

const tempDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'plazma-server-'));

const runServer = (dataDir, port, env = {}) => spawn(process.execPath, ['server.js'], {
	cwd: root,
	env: {
		PATH: process.env.PATH,
		DATA_DIR: dataDir,
		PORT: String(port),
		APP_USER: USER,
		APP_PASSWORD: PASSWORD,
		SESSION_SECRET: 's'.repeat(64),
		COOKIE_SECURE: 'false',
		NODE_NO_WARNINGS: '1',
		...env,
	},
	stdio: ['ignore', 'pipe', 'pipe'],
});

const startServer = async ({ dataDir = tempDir(), env = {} } = {}) => {
	const port = await freePort();
	const child = runServer(dataDir, port, env);
	let output = '';
	child.stdout.on('data', (d) => (output += d));
	child.stderr.on('data', (d) => (output += d));
	const base = `http://127.0.0.1:${port}`;
	for (let i = 0; i < 100; i++) {
		if (child.exitCode !== null) throw new Error('сервер не запустился:\n' + output);
		try {
			if ((await fetch(base + '/healthz')).ok) break;
		} catch (e) {}
		await new Promise((r) => setTimeout(r, 100));
	}
	let cookie = '';
	const request = (method, url, { body, headers = {}, auth = true, root = false } = {}) => {
		const isBuffer = Buffer.isBuffer(body);
		return fetch(base + (root ? '' : APP) + url, {
			method,
			redirect: 'manual',
			headers: {
				...(auth && cookie ? { cookie } : {}),
				...(body !== undefined && !isBuffer ? { 'Content-Type': 'application/json' } : {}),
				...headers,
			},
			body: body === undefined ? undefined : isBuffer ? body : typeof body === 'string' ? body : JSON.stringify(body),
		});
	};
	const login = async () => {
		const res = await request('POST', '/api/login', { body: { user: USER, password: PASSWORD }, auth: false });
		cookie = (res.headers.get('set-cookie') || '').split(';')[0];
		return res;
	};
	const json = async (method, url, opts) => {
		const res = await request(method, url, opts);
		return { status: res.status, body: res.status === 204 ? null : await res.json() };
	};
	const upload = (buffer = fixture, name = 'results.xlsx') =>
		json('POST', '/api/uploads', { body: buffer, headers: { 'Content-Type': XLSX, 'X-File-Name': encodeURIComponent(name) } });
	const stop = () => new Promise((resolve) => {
		if (child.exitCode !== null) return resolve();
		child.once('exit', resolve);
		child.kill();
	});
	return { base, dataDir, child, request, json, login, upload, stop, output: () => output };
};

const fixtureWith = async (edit) => {
	const workbook = new ExcelJS.Workbook();
	await workbook.xlsx.load(fixture);
	edit(workbook.getWorksheet('Results'));
	return Buffer.from(await workbook.xlsx.writeBuffer());
};

module.exports = { root, APP, fixture, XLSX, USER, PASSWORD, today, yy, tempDir, freePort, runServer, startServer, fixtureWith };
