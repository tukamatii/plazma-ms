// Анализы на сайте: по этому списку строятся стартовая страница и переключатель в шапке.
// Новый анализ — новая строка здесь и своё приложение под его path

const APPS = [
	{ id: 'sea', name: 'Морская вода', about: 'Отчёты ПЛАЗМА-МС по анализу воды морского аквариума', path: '/sea/' },
	{ id: 'kha', name: 'Протокол КХА', about: 'Протоколы КХА: элементы по пробам и ПДК', path: '/kha/' },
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

const appById = (id) => APPS.find((a) => a.id === id);

// Репозиторий публичный: значок тестов GitHub Actions и ссылка на код — в подвале стартовой страницы
const REPO = 'https://github.com/tukamatii/plazma-ms';
// build — что записал deploy.sh при выкладке: { version, commit, built, branch }; локально его нет
const startFooter = (build) => {
	const branch = build && /^[\w./-]+$/.test(build.branch || '') ? build.branch : 'main';
	const parts = [];
	if (build && build.version) parts.push(`Версия ${escapeHtml(build.version)}`);
	if (build && build.commit) parts.push(`коммит <a href="${REPO}/commit/${escapeHtml(build.commit)}">${escapeHtml(build.commit)}</a>`);
	if (build && build.built) parts.push(`собрано ${escapeHtml(build.built)}`);
	const badge = `<a href="${REPO}/actions/workflows/tests.yml?query=branch%3A${encodeURIComponent(branch)}">`
		+ `<img src="${REPO}/actions/workflows/tests.yml/badge.svg?branch=${encodeURIComponent(branch)}" alt="Тесты на GitHub" height="20"></a>`;
	return `${parts.length ? `<span>${parts.join(' · ')}</span>` : ''}<span class="build-badge">${badge}`
		+ `<a href="${REPO}">Исходный код на GitHub</a></span>`;
};

module.exports = { APPS, appById, startList, switcher, startFooter };
