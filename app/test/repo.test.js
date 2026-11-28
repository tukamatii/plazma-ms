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
	execFileSync('bash', ['-n', path.join(repo, 'host', 'monitoring', 'plazma-autoheal.sh')]);
});

test('все модули приложения проходят node --check', () => {
	const files = jsFiles(app);
	assert.ok(files.length >= 15);
	for (const file of files) execFileSync(process.execPath, ['--check', file]);
});

test('deploy.sh не отправляет на сервер локальные секреты и рабочие файлы', () => {
	const script = fs.readFileSync(path.join(repo, 'deploy.sh'), 'utf8');
	for (const excluded of ['data/', '.env', '.env.dev', '.claude/', '.specify/', 'specs/', 'traefik/acme/']) {
		assert.ok(script.includes(`--exclude='${excluded}'`), excluded);
	}
});

test('секреты и данные не попадают в git и в образ', () => {
	const gitignore = fs.readFileSync(path.join(repo, '.gitignore'), 'utf8').split('\n');
	for (const entry of ['.env', '.env.dev', 'data/']) assert.ok(gitignore.includes(entry), entry);
	const dockerignore = fs.readFileSync(path.join(repo, '.dockerignore'), 'utf8').split('\n');
	for (const entry of ['.env', 'data', 'app/data', 'app/test']) assert.ok(dockerignore.includes(entry), entry);
});
