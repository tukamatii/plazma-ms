const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createSessions } = require('../lib/session');

const SECRET = 'a'.repeat(64);
const tempFile = (t) => {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'plazma-session-'));
	t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
	return path.join(dir, 'session.json');
};
const make = (t, over = {}) => createSessions({ user: 'lab', password: 'pw', secret: SECRET, secure: true, revokeFile: tempFile(t), ...over });
const issue = (sessions) => {
	const res = { cookies: [], append(name, value) { this.cookies.push(value); } };
	sessions.setCookie(res);
	return res.cookies[0];
};
const reqWith = (setCookie) => ({ headers: { cookie: 'other=1; ' + setCookie.split(';')[0] } });

test('логин и пароль сверяются точно', (t) => {
	const s = make(t);
	assert.equal(s.checkCredentials('lab', 'pw'), true);
	assert.equal(s.checkCredentials('lab', 'PW'), false);
	assert.equal(s.checkCredentials('Lab', 'pw'), false);
	assert.equal(s.checkCredentials('', ''), false);
});

test('cookie: выданная принимается, атрибуты безопасные', (t) => {
	const s = make(t);
	const cookie = issue(s);
	assert.match(cookie, /^__Host-plazma_session=/);
	assert.match(cookie, /HttpOnly/);
	assert.match(cookie, /SameSite=Strict/);
	assert.match(cookie, /Secure/);
	assert.match(cookie, /Max-Age=2592000/);
	assert.equal(s.fromRequest(reqWith(cookie)), true);
	assert.equal(s.fromRequest({ headers: {} }), false);
});

test('без HTTPS имя cookie обычное и без Secure', (t) => {
	const cookie = issue(make(t, { secure: false }));
	assert.match(cookie, /^plazma_session=/);
	assert.doesNotMatch(cookie, /Secure/);
});

test('подделанная подпись или данные — отказ', (t) => {
	const s = make(t);
	const value = issue(s).split(';')[0].split('=')[1];
	const [payload, sig] = value.split('.');
	const forged = Buffer.from(JSON.stringify({ u: 'lab', iat: Date.now(), exp: Date.now() + 1e12 })).toString('base64url');
	for (const bad of [`${payload}.${sig.slice(0, -2)}xx`, `${forged}.${sig}`, payload, `${payload}.${sig}.x`, 'garbage']) {
		assert.equal(s.fromRequest({ headers: { cookie: `__Host-plazma_session=${bad}` } }), false, bad);
	}
});

test('сессия истекает через 30 дней', (t) => {
	const s = make(t);
	const cookie = issue(s);
	const now = Date.now();
	t.mock.method(Date, 'now', () => now + 31 * 24 * 3600 * 1000);
	assert.equal(s.fromRequest(reqWith(cookie)), false);
});

test('«выйти везде» отзывает выданные раньше и переживает перезапуск', (t) => {
	const revokeFile = tempFile(t);
	const s = make(t, { revokeFile });
	const old = issue(s);
	const now = Date.now();
	t.mock.method(Date, 'now', () => now + 1000);
	s.revokeAll();
	assert.equal(s.fromRequest(reqWith(old)), false);
	t.mock.method(Date, 'now', () => now + 2000);
	const fresh = issue(s);
	assert.equal(s.fromRequest(reqWith(fresh)), true);
	const restarted = make(t, { revokeFile });
	assert.equal(restarted.fromRequest(reqWith(old)), false);
	assert.equal(restarted.fromRequest(reqWith(fresh)), true);
});

test('смена пароля или секрета завершает сессии', (t) => {
	const cookie = issue(make(t));
	assert.equal(make(t, { password: 'new' }).fromRequest(reqWith(cookie)), false);
	assert.equal(make(t, { secret: 'b'.repeat(64) }).fromRequest(reqWith(cookie)), false);
	assert.equal(make(t, { user: 'other' }).fromRequest(reqWith(cookie)), false);
});

test('«выйти» отзывает только свой токен и переживает перезапуск', (t) => {
	const revokeFile = tempFile(t);
	const s = make(t, { revokeFile });
	// чужой выдан раньше: «выйти везде» в этот момент отозвал бы и его
	const other = issue(s);
	const now = Date.now();
	t.mock.method(Date, 'now', () => now + 1);
	const mine = issue(s);
	s.revoke(reqWith(mine));
	assert.equal(s.fromRequest(reqWith(mine)), false);
	assert.equal(s.fromRequest(reqWith(other)), true);
	const restarted = make(t, { revokeFile });
	assert.equal(restarted.fromRequest(reqWith(mine)), false);
	assert.equal(restarted.fromRequest(reqWith(other)), true);
});

test('отозванный токен хранится, пока не истёк бы сам', (t) => {
	const revokeFile = tempFile(t);
	const s = make(t, { revokeFile });
	const first = issue(s);
	s.revoke(reqWith(first));
	assert.equal(Object.keys(JSON.parse(fs.readFileSync(revokeFile, 'utf8')).revoked).length, 1);
	const now = Date.now();
	t.mock.method(Date, 'now', () => now + 31 * 24 * 3600 * 1000);
	s.revoke(reqWith(issue(s)));
	assert.equal(Object.keys(JSON.parse(fs.readFileSync(revokeFile, 'utf8')).revoked).length, 1);
});

test('«выйти» с недействительным токеном ничего не пишет', (t) => {
	const revokeFile = tempFile(t);
	const s = make(t, { revokeFile });
	s.revoke({ headers: {} });
	s.revoke({ headers: { cookie: '__Host-plazma_session=garbage' } });
	assert.equal(fs.existsSync(revokeFile), false);
});

test('файл 2.0.0 без revoked читается', (t) => {
	const revokeFile = tempFile(t);
	const old = issue(make(t, { revokeFile }));
	const now = Date.now();
	fs.writeFileSync(revokeFile, JSON.stringify({ notBefore: now + 1000 }));
	t.mock.method(Date, 'now', () => now + 2000);
	const s = make(t, { revokeFile });
	assert.equal(s.fromRequest(reqWith(old)), false);
	assert.equal(s.fromRequest(reqWith(issue(s))), true);
});
