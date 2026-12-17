// Страница без сборки: ошибку в шаблоне или опечатку в имени иначе увидит только браузер.
// Компилируем шаблон тем же lib/template.js, что и сервер при старте, и сверяем имена в шаблоне с компонентом.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'views', 'index.html'), 'utf8');
const appJs = fs.readFileSync(path.join(root, 'public', 'app.js'), 'utf8');
const template = html.slice(html.indexOf('>', html.indexOf('<div id="app"')) + 1, html.lastIndexOf('</div>'));

const { compilePage } = require('../lib/template');

const componentOptions = () => {
	let options;
	const Vue = { createApp: (o) => ((options = o), { mount() {} }), nextTick: (fn) => Promise.resolve().then(fn) };
	vm.runInNewContext(appJs, { Vue, console, window: {}, location: { hash: '', search: '' }, URLSearchParams, Blob: class {}, setTimeout, clearTimeout });
	return options;
};

test('шаблон компилируется без ошибок и предупреждений', () => {
	const problems = [];
	try {
		compilePage(html);
	} catch (e) {
		problems.push(e.message);
	}
	assert.deepEqual(problems, []);
});

test('app.js создаёт компонент с data, computed, methods и mounted', () => {
	const options = componentOptions();
	assert.equal(typeof options.data, 'function');
	assert.equal(typeof options.mounted, 'function');
	assert.ok(Object.keys(options.methods).length > 20);
});

const JS_WORDS = new Set(['true', 'false', 'null', 'undefined', 'typeof', 'in', 'of', 'new', 'Number', 'String', 'JSON', 'Math', 'Date', '$event', '$refs', '$el']);
const expressions = () => {
	const list = [];
	for (const m of template.matchAll(/\s(?::|@|v-)[\w.:-]+="([^"]*)"/g)) list.push(m[1]);
	for (const m of template.matchAll(/\{\{([\s\S]*?)\}\}/g)) list.push(m[1]);
	return list;
};
const aliases = () => {
	const names = new Set();
	for (const m of template.matchAll(/v-for="\(?([\w\s,]+?)\)?\s+in\s/g)) m[1].split(',').forEach((n) => names.add(n.trim()));
	return names;
};
// Корневые имена выражения: без строк, без свойств после точки, без ключей объектов
const rootNames = (expr) => expr
	.replace(/'(?:[^'\\]|\\.)*'|`(?:[^`\\]|\\.)*`/g, "''")
	.replace(/\(?[\w\s,]+?\)?\s+in\s/, '')
	.match(/(?<![.\w$'])[A-Za-z_$][\w$]*(?!\s*:(?!:))/g) || [];

test('все имена из шаблона есть в компоненте', () => {
	const options = componentOptions();
	const known = new Set([
		...Object.keys(options.data()),
		...Object.keys(options.computed),
		...Object.keys(options.methods),
		...aliases(),
		...JS_WORDS,
	]);
	const unknown = new Set();
	for (const expr of expressions()) for (const name of rootNames(expr)) if (!known.has(name)) unknown.add(name);
	assert.deepEqual([...unknown], []);
});

test('ref и id, на которые ссылается app.js, есть в шаблоне', () => {
	for (const ref of ['newName', 'dialog', 'tab-history', 'tab-upload', 'tab-elements']) assert.match(template, new RegExp(`ref="${ref}"`), ref);
	for (const prefix of ['handle-', 'col-']) assert.ok(template.includes(`'${prefix}' + item._id`), prefix);
	for (const prefix of ['del-', 'restore-', 'card-', 'comment-', 'compare-upload-', 'values-', 'open-', 'outside-', 'card-body-']) assert.ok(template.includes(`'${prefix}' + s.row`), prefix);
	assert.match(template, /id="toggle-deleted"/);
});

test('compilePage: разметка нормализуется как в браузере, страница остаётся без шаблона', () => {
	const page = '<!doctype html><html><body><div id="app" v-cloak><table><tr v-for="r in rows"><td>{{ r }}</td></tr></table>'
		+ '<p>A &amp; B</p></div><script src="x.js"></script></body></html>';
	const out = compilePage(page);
	// браузер вставляет <tbody> между <table> и <tr>: без этого селекторы и раскладка разошлись бы
	assert.match(out.template, /<table><tbody><tr v-for="r in rows">/);
	assert.equal(out.page, '<!doctype html><html><body><div id="app" v-cloak></div><script src="x.js"></script></body></html>');
	assert.match(out.render, /^window\.PLAZMA_RENDER = \(function \(\) \{/);
	assert.doesNotMatch(out.render, /new Function|eval\(/);
	assert.throws(() => compilePage('<div id="app"><p v-if=">"></p></div>'), /не компилируется/);
	assert.throws(() => compilePage('<main></main>'), /нет <div id="app">/);
});
