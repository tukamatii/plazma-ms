// Шаблон страницы компилируется на сервере при старте, а не в браузере: тогда CSP обходится без 'unsafe-eval'.
// Браузер раньше компилировал innerHTML элемента #app, то есть разметку уже после своего HTML-парсера
// (например, со вставленным <tbody>). parse5 разбирает HTML по тому же стандарту, поэтому компилятор
// получает ту же разметку, что видел браузер.

const { parse, serialize } = require('parse5');
const { compile } = require('@vue/compiler-dom');

const findApp = (node) => {
	if (node.tagName === 'div' && node.attrs.some((a) => a.name === 'id' && a.value === 'app')) return node;
	for (const child of node.childNodes || []) {
		const found = findApp(child.content || child);
		if (found) return found;
	}
	return null;
};

// html — страница целиком; возвращает разметку #app, страницу без неё и код render.js
const compilePage = (html) => {
	const app = findApp(parse(html));
	if (!app) throw new Error('В странице нет <div id="app">');
	const template = serialize(app);
	const problems = [];
	const { code } = compile(template, {
		mode: 'function',
		// как в однофайловых компонентах: выражения разбираются при компиляции, ошибка в шаблоне видна на старте
		prefixIdentifiers: true,
		hoistStatic: true,
		cacheHandlers: true,
		onError: (e) => problems.push(e.message),
		onWarn: (e) => problems.push(e.message),
	});
	if (problems.length) throw new Error('Шаблон #app не компилируется: ' + problems.join('; '));
	const open = html.indexOf('<div id="app"');
	const start = html.indexOf('>', open) + 1;
	const end = html.lastIndexOf('</div>');
	if (open < 0 || end < start) throw new Error('Не найдены границы <div id="app">');
	return {
		template,
		page: html.slice(0, start) + html.slice(end),
		render: `window.PLAZMA_RENDER = (function () {\n${code}\n})();\n`,
	};
};

module.exports = { compilePage };
