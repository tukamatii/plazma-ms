// Анализы на сайте: по этому списку строятся стартовая страница и переключатель в шапке.
// Новый анализ — новая строка здесь и своё приложение под его path

const APPS = [
	{ id: 'sea', name: 'Морская вода', about: 'Отчёты ПЛАЗМА-МС по анализу воды морского аквариума', path: '/sea/' },
];

const escapeHtml = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

// Пункты стартовой страницы
const startList = () => APPS.map((a) => `<li><a class="app-link" href="${escapeHtml(a.path)}">`
	+ `<strong>${escapeHtml(a.name)}</strong><span>${escapeHtml(a.about)}</span></a></li>`).join('\n');

// Переключатель в шапке: кнопка с текущим анализом, по ней — все анализы и стартовая страница
const switcher = (currentId) => {
	const current = APPS.find((a) => a.id === currentId);
	const items = APPS.map((a) => `<li><a href="${escapeHtml(a.path)}"${a.id === currentId ? ' aria-current="page"' : ''}>${escapeHtml(a.name)}</a></li>`);
	return `<details class="apps" id="apps"><summary aria-label="Анализ: ${escapeHtml(current.name)}. Сменить">${escapeHtml(current.name)}</summary>`
		+ `<ul class="apps-menu">${items.join('')}<li class="apps-all"><a href="/">Все анализы</a></li></ul></details>`;
};

module.exports = { APPS, startList, switcher };
