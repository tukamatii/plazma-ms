// Проверки вне кода приложения: скрипты выкладки и бэкапа, синтаксис всех модулей.

const test = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const app = path.join(__dirname, '..');
const repo = path.join(app, '..');

const jsFiles = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
	const full = path.join(dir, e.name);
	if (e.isDirectory()) return e.name === 'node_modules' ? [] : jsFiles(full);
	return e.name.endsWith('.js') && !e.name.startsWith('vue-') ? [full] : [];
});

test('shell-скрипты синтаксически корректны', () => {
	execFileSync('bash', ['-n', path.join(repo, 'deploy.sh')]);
	execFileSync('sh', ['-n', path.join(repo, 'host', 'backup', 'plazma-backup.sh')]);
	execFileSync('sh', ['-n', path.join(repo, 'host', 'backup', 'plazma-restore-check.sh')]);
	execFileSync('bash', ['-n', path.join(repo, 'host', 'monitoring', 'plazma-autoheal.sh')]);
});

test('все модули приложения проходят node --check', () => {
	const files = jsFiles(app);
	assert.ok(files.length >= 15);
	for (const file of files) execFileSync(process.execPath, ['--check', file]);
});

test('deploy.sh не отправляет на сервер локальные секреты и рабочие файлы', () => {
	const script = fs.readFileSync(path.join(repo, 'deploy.sh'), 'utf8');
	for (const excluded of ['data/', '.env', '.env.dev', '.claude/', '.specify/', 'specs/', '.github/', 'traefik/acme/']) {
		assert.ok(script.includes(`--exclude='${excluded}'`), excluded);
	}
});

test('прод берёт образ из GHCR с конкретной версией по умолчанию, её читают deploy.sh и CI', () => {
	const compose = fs.readFileSync(path.join(repo, 'docker-compose.yml'), 'utf8');
	const service = compose.slice(compose.indexOf('\n  plazma:'));
	assert.match(service, /^ {4}image: "ghcr\.io\/tukamatii\/plazma-ms:\$\{PLAZMA_VERSION:-\d+\.\d+\.\d+(-rc\.\d+)?\}"$/m);
	assert.doesNotMatch(service.split('\n  plazma-')[0], /^ {4}build:/m);
	const script = fs.readFileSync(path.join(repo, 'deploy.sh'), 'utf8');
	assert.ok(script.includes('ghcr.io\\/tukamatii\\/plazma-ms:${PLAZMA_VERSION:-'));
	const release = fs.readFileSync(path.join(repo, '.github', 'workflows', 'release.yml'), 'utf8');
	assert.ok(release.includes('IMAGE: "ghcr.io/tukamatii/plazma-ms"'));
});

test('секреты и данные не попадают в git и в образ', () => {
	const gitignore = fs.readFileSync(path.join(repo, '.gitignore'), 'utf8').split('\n');
	for (const entry of ['.env', '.env.dev', 'data/']) assert.ok(gitignore.includes(entry), entry);
	const dockerignore = fs.readFileSync(path.join(repo, '.dockerignore'), 'utf8').split('\n');
	for (const entry of ['.env', 'data', 'app/data', 'app/test']) assert.ok(dockerignore.includes(entry), entry);
});

test('fail2ban считает только неудачные попытки входа', () => {
	const conf = fs.readFileSync(path.join(repo, 'host', 'fail2ban', 'filter.d', 'traefik-auth.conf'), 'utf8');
	const failregex = /^failregex = (.+)$/m.exec(conf)[1];
	const re = new RegExp(failregex.replace('<ADDR>', '(?<host>[0-9a-f.:]+)'));
	// строка access-лога Traefik v3 в JSON, поля по алфавиту, как пишет Traefik
	const line = (method, path, status) => JSON.stringify({
		ClientHost: '203.0.113.7', DownstreamStatus: status, RequestMethod: method, RequestPath: path, StartUTC: '2026-11-28T10:00:00.123456789Z',
	});
	// /api/login — адрес до переезда под /sea, его шлёт прод на старой версии
	for (const p of ['/sea/api/login', '/sea/api/login?x=1', '/kha/api/login', '/kha/api/login?x=1', '/api/login', '/api/login?x=1']) {
		assert.equal(re.exec(line('POST', p, 401))?.groups.host, '203.0.113.7', p);
	}
	for (const [method, p, status] of [
		['POST', '/sea/api/uploads/1/samples/7/delete', 401], ['PUT', '/sea/api/settings', 401], ['POST', '/sea/api/logout', 401],
		['POST', '/sea/api/login', 204], ['GET', '/sea/api/login', 401], ['POST', '/sea/api/login/', 401], ['POST', '/sea/api/loginx', 401],
		['POST', '/SEA/api/login', 401], ['POST', '/other/api/login', 401], ['POST', '/sea/sea/api/login', 401],
		['POST', '/KHA/api/login', 401], ['POST', '/kha/api/login/', 401], ['POST', '/kha/api/protocols', 401], ['POST', '/kha/api/login', 204],
		['POST', '/api/uploads/1/samples/7/delete', 401], ['POST', '/api/login', 204], ['POST', '/api/login/', 401],
	]) assert.equal(re.test(line(method, p, status)), false, `${method} ${p} ${status}`);
});
