const { createApp, nextTick } = Vue;

const XLSX_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const SAVE_DELAY_MS = 800;
const RETRY_S = [5, 15, 30];
const TOAST_MS = 7000;
// уведомление с «Вернуть» дольше: до кнопки ещё надо добраться, с клавиатуры — тем более
const TOAST_UNDO_MS = 20000;
let nextId = 1;

// В настройках и в PDF формулы записаны тегами: SO<sub>4</sub><sup>2-</sup>.
// В полях ввода показываем их символами SO₄²⁻ и при сохранении превращаем обратно в теги.
const SUB = { 0: '₀', 1: '₁', 2: '₂', 3: '₃', 4: '₄', 5: '₅', 6: '₆', 7: '₇', 8: '₈', 9: '₉', '+': '₊', '-': '₋' };
const SUP = { 0: '⁰', 1: '¹', 2: '²', 3: '³', 4: '⁴', 5: '⁵', 6: '⁶', 7: '⁷', 8: '⁸', 9: '⁹', '+': '⁺', '-': '⁻' };
const invert = (map) => Object.fromEntries(Object.entries(map).map(([k, v]) => [v, k]));
const FROM_SUB = invert(SUB), FROM_SUP = invert(SUP);
const tagsToChars = (name) => String(name ?? '').replace(/<(sub|sup)>([0-9+-]*)<\/\1>/gi, (m, tag, text) =>
	[...text].map((ch) => (tag.toLowerCase() === 'sub' ? SUB : SUP)[ch]).join(''));
const charsToTags = (name) => String(name ?? '')
	.replace(/[₀-₉₊₋]+/g, (m) => '<sub>' + [...m].map((ch) => FROM_SUB[ch]).join('') + '</sub>')
	.replace(/[⁰¹²³⁴-⁹⁺⁻]+/g, (m) => '<sup>' + [...m].map((ch) => FROM_SUP[ch]).join('') + '</sup>');

const withId = (row) => ({ ...row, name: tagsToChars(row.name), _id: nextId++ });
const withoutId = ({ _id, ...row }) => ({ ...row, name: charsToTags(row.name) });
const json = (v) => JSON.stringify(v);
// номер отчёта из поля: целое 1–99999 или null; текст ошибки — как у сервера
const NUMBER_TEXT = 'Номер отчёта — целое число от 1 до 99999';
const reportNumber = (input) => (/^\s*\d{1,5}\s*$/.test(input) && Number(input) >= 1 ? Number(input) : null);
const NUMBER = /^\s*-?\d+(?:[.,]\d+)?(?:[eE][-+]?\d+)?\s*$/;
const SAMPLE_FIELDS = ['number', 'zakaz4ik', 'dateOtb', 'obem', 'include', 'comment', 'compareUpload', 'compareMark'];
// общие поля, которые правятся у прошлой загрузки в режиме «как в отчётах этой загрузки»
const ARCHIVE_FIELDS = ['date', 'dataAnalize', 'pribor'];
const archiveCommon = (common) => Object.fromEntries(ARCHIVE_FIELDS.map((f) => [f, common[f] ?? '']));
const TABS = ['history', 'upload', 'elements'];
const tabFromHash = () => TABS.find((t) => location.hash === '#' + t) || 'history';
const PLURAL = new Intl.PluralRules('ru');
const SAMPLE_WORDS = { one: 'проба', few: 'пробы', many: 'проб', other: 'пробы' };
const DATE = /^(\d{2})\.(\d{2})\.(\d{4})$/;
const MAX_IMPORT_BYTES = 1024 * 1024;
const FILTER_OPTIONS = {
	all: 'все пробы',
	included: 'отмеченные для PDF и ZIP',
	out: 'вне нормы',
	noVolume: 'без объёма',
	nodata: 'с «нет данных»',
	invalid: 'с ошибкой настроек',
};
// Пробы, которые стоит проверить перед выгрузкой: ключ фильтра → условие
const FILTER_TESTS = {
	all: () => true,
	included: (s, f) => f.include,
	out: (s) => s.counts.high + s.counts.low > 0,
	noVolume: (s, f) => !String(f.obem ?? '').trim(),
	nodata: (s) => s.counts.nodata > 0,
	invalid: (s) => s.counts.invalid > 0,
};
const WARNINGS = {
	'bad-template': 'Строка-шаблон должна быть номером строки, например 4.',
	'sheet-missing': 'В файле нет листа «{sheet}». Проверьте лист на вкладке «Новая загрузка».',
	'too-many': 'В файле больше 200 проб — показаны первые 200.',
};

class AuthError extends Error {}
class ConflictError extends Error {}

// после любого успешного ответа: сессия снова действует (страница снимает «сессия закончилась»)
let onApiOk = () => {};
const TIMEOUT_MS = 30000;
const LONG_TIMEOUT_MS = 120000;

// Без ответа дольше timeoutMs — «сервер не отвечает»: зависшее соединение не держит кнопки занятыми
async function api(method, url, body, headers = {}, timeoutMs = TIMEOUT_MS) {
	const abort = new AbortController();
	const timer = setTimeout(() => abort.abort(), timeoutMs);
	try {
		let res;
		try {
			res = await fetch(url, {
				method,
				headers: body === undefined || body instanceof Blob ? headers : { 'Content-Type': 'application/json', ...headers },
				body: body === undefined || body instanceof Blob ? body : JSON.stringify(body),
				signal: abort.signal,
			});
		} catch (e) {
			throw new Error(abort.signal.aborted ? 'сервер не отвечает' : 'нет связи с сервером');
		}
		if (res.status === 401) throw new AuthError('сессия закончилась');
		const data = res.status === 204 ? null : await res.json().catch(() => null);
		if (res.status === 409) throw Object.assign(new ConflictError((data && data.message) || 'конфликт'), { part: data && data.conflict });
		if (!res.ok) throw Object.assign(new Error((data && data.message) || `ошибка сервера (${res.status})`), { status: res.status });
		onApiOk();
		return data;
	} finally {
		clearTimeout(timer);
	}
}
// ответы, которые повтор не исправит: неверный запрос, запрещено, слишком большой
const FINAL_STATUSES = [400, 403, 413];

const fileNameFrom = (res, fallback) => {
	const m = /filename\*=UTF-8''([^;]+)/.exec(res.headers.get('content-disposition') || '');
	return m ? decodeURIComponent(m[1]) : fallback;
};

createApp({
	// функция render приходит готовой из assets/render.js: шаблон компилирует сервер (lib/template.js)
	render: window.PLAZMA_RENDER,
	data: () => ({
		loaded: false,
		tab: tabFromHash(),
		common: {},
		commonRev: 0,
		arrDiagram: [],
		elementsRev: 0,
		// то, что лежит на сервере: по разнице с ним видно, что сохранять
		saved: { common: '', elements: '' },
		uploads: [],
		keep: { keepDays: 0, keepMb: 0 },
		uploadId: null,
		settingsMode: 'snapshot',
		sampleData: null,
		showDeleted: false,
		// следующий номер отчёта года; input — то, что в поле, сохраняется при уходе с него
		counter: { year: 0, next: 0, input: '', error: '' },
		// «Перенумеровать пробы с №» текущей загрузки
		renumber: { input: '', error: '', busy: false },
		// даты отчёта и анализа перешли от прошлой загрузки: подсвечены, пока их не поправят или не подтвердят
		datesToCheck: false,
		// правки проб текущей загрузки по маркировке; dirtyMarks — ещё не сохранённые
		sampleFields: {},
		dirtyMarks: new Set(),
		// общие поля открытого архива из его снимка; saved — то, что лежит на сервере
		archive: { id: null, common: {}, rev: 0, saved: '' },
		// conflict — какая часть разошлась с другой вкладкой ('common', 'elements', 'archiveCommon'); её правки ждут «Обновить данные»
		save: { state: 'idle', error: '', timer: null, pending: null, queued: false, retry: 0, conflict: '' },
		loadError: '',
		sessionExpired: false,
		upload: { busy: false, name: '', error: '', labelChanges: [] },
		pdf: { busy: '', error: '' },
		// карточки проб: раскрытые строки, их значения по строке Excel, открытая правка заключения или сравнения
		openRows: new Set(),
		// развёрнутые карточки и открытый перечень «вне нормы» — по строке Excel
		cardOpen: new Set(),
		outsideOpen: new Set(),
		cardValues: {},
		cardsKey: '',
		editing: { row: null, part: '' },
		compare: { uploadId: '', samples: [], loading: false, error: '' },
		filter: { query: '', kind: 'all' },
		filterOptions: FILTER_OPTIONS,
		headerDefaults: { header: '', title: '' },
		dropOver: false,
		drag: { from: null, over: null },
		newName: '',
		toast: null,
		// окно подтверждения страницы вместо системного confirm(): { title, text, warning, list, listTitle, ok, danger }
		dialog: null,
		// уходим со страницы сами (выход, другой анализ): системное «Покинуть сайт?» не нужно
		leaving: false,
		announce: '',
	}),

	computed: {
		saveText() {
			return { idle: '', saving: 'Сохраняю…', saved: 'Все изменения сохранены', error: 'Не сохранено: ' + this.save.error }[this.save.state];
		},
		elementsJson() {
			return json(this.arrDiagram.map(withoutId));
		},
		dirtySettings() {
			return json(this.common) !== this.saved.common || this.elementsJson !== this.saved.elements;
		},
		settingsBlocked() {
			return this.save.conflict === 'common' || this.save.conflict === 'elements';
		},
		archiveBlocked() {
			return this.save.conflict === 'archiveCommon' || this.save.conflict === 'current';
		},
		conflictText() {
			const what = { common: 'Общие поля', elements: 'Пороги элементов', archiveCommon: 'Общие поля этой загрузки', current: 'Эту загрузку' }[this.save.conflict];
			return what ? `${what} изменили в другой вкладке — ваши последние правки там не сохранены. Правки проб сохраняются как обычно.` : '';
		},
		dirtyArchive() {
			return this.archive.id !== null && json(this.archive.common) !== this.archive.saved;
		},
		dirty() {
			return this.dirtySettings || this.dirtyArchive || this.dirtyMarks.size > 0 || !!this.save.timer || !!this.save.pending || this.save.state === 'error';
		},
		allSamples() {
			return this.sampleData ? this.sampleData.samples : [];
		},
		samples() {
			return this.allSamples.filter((s) => !s.deleted);
		},
		deletedSamples() {
			return this.allSamples.filter((s) => s.deleted);
		},
		selectedUpload() {
			return this.uploads.find((u) => u.id === this.uploadId) || null;
		},
		currentUpload() {
			return this.uploads.find((u) => u.current) || null;
		},
		isArchive() {
			return !!this.selectedUpload && !this.selectedUpload.current;
		},
		// что показывают поля архива: в «текущие» — живые общие поля, их не правят
		archiveView() {
			if (this.settingsMode === 'current') return archiveCommon(this.common);
			return this.archive.id === this.uploadId ? this.archive.common : null;
		},
		includedCount() {
			return this.samples.filter((s) => this.sampleFields[s.mark] && this.sampleFields[s.mark].include).length;
		},
		visibleSamples() {
			const query = this.filter.query.trim().toLowerCase();
			const test = FILTER_TESTS[this.filter.kind] || FILTER_TESTS.all;
			return this.samples.filter((s) => {
				const f = this.sampleFields[s.mark];
				if (!f || !test(s, f)) return false;
				return !query || [s.mark, f.number, f.zakaz4ik].some((v) => String(v ?? '').toLowerCase().includes(query));
			});
		},
		allIncluded() {
			return this.visibleSamples.length > 0 && this.visibleSamples.every((s) => this.sampleFields[s.mark].include);
		},
		// Сводка по отмеченным пробам: что уйдёт клиенту неполным
		checks() {
			const included = this.samples.filter((s) => this.sampleFields[s.mark] && this.sampleFields[s.mark].include);
			const count = (kind) => included.filter((s) => FILTER_TESTS[kind](s, this.sampleFields[s.mark])).length;
			return [
				{ kind: 'noVolume', text: 'без объёма' },
				{ kind: 'nodata', text: 'с «нет данных»' },
				{ kind: 'invalid', text: 'с ошибкой настроек' },
			].map((c) => ({ ...c, n: count(c.kind) })).filter((c) => c.n).map((c) => ({ kind: c.kind, text: `${c.text} — ${c.n}` }));
		},
		elementCount() {
			return this.arrDiagram.filter((d) => d.kind !== 'section').length;
		},
		headerLineCount() {
			return String(this.common.header ?? '').split('\n').filter((l) => l.trim()).length;
		},
		labels() {
			return (this.sampleData && this.sampleData.labels) || {};
		},
		// откуда год номера: из даты отчёта или сегодняшний; дата прошлого года — повод проверить
		yearInfo() {
			const now = Number(new Date().toLocaleDateString('en-CA', { timeZone: 'Europe/Moscow' }).slice(0, 4));
			const fromDate = /(\d{4})\s*$/.test(String(this.common.date ?? ''));
			const year = this.counter.year || now;
			return { yy: String(year).slice(-2), fromDate, date: this.common.date, year, now, mismatch: fromDate && year !== now };
		},
		// ручной номер: вид 240-26 и не тот же, что у другой маркировки загрузки
		numberProblems() {
			const problems = {}, owners = {};
			for (const s of this.samples) {
				const number = String(this.sampleFields[s.mark]?.number ?? '').trim();
				if (!number || problems[s.mark]) continue;
				if (!/^\d{3,5}-\d{2}$/.test(number)) problems[s.mark] = 'Нужен номер вида 240-26';
				else if (owners[number] && owners[number] !== s.mark) problems[s.mark] = 'Такой номер у пробы ' + owners[number];
				else owners[number] = s.mark;
			}
			return problems;
		},
		elementProblems() {
			const all = this.arrDiagram.filter((d) => d.kind !== 'section')
				.map((d) => ({ d, problems: this.rowProblems(d) })).filter((x) => x.problems.length)
				.map(({ d, problems }) => ({
					id: d._id, name: this.plain(d.name) || 'без названия', text: problems.map((p) => p.text).join(', '), field: problems[0].field,
				}));
			return { list: all.slice(0, 10), more: Math.max(all.length - 10, 0) };
		},
		allOpen() {
			return this.visibleSamples.length > 0 && this.visibleSamples.every((s) => this.openRows.has(s.row));
		},
		editingSample() {
			return this.samples.find((s) => s.row === this.editing.row) || null;
		},
		compareChoices() {
			const sample = this.editingSample;
			if (!sample) return [];
			const client = String(this.sampleFields[sample.mark]?.zakaz4ik ?? '').trim().toLowerCase();
			const self = String(this.compare.uploadId) === String(this.uploadId);
			return this.compare.samples
				.filter((s) => !(self && s.mark === sample.mark))
				.map((s) => ({ mark: s.mark, same: !!client && String(s.zakaz4ik ?? '').trim().toLowerCase() === client }))
				.sort((a, b) => b.same - a.same);
		},
		warningText() {
			const w = this.sampleData && this.sampleData.warning;
			return w ? WARNINGS[w].replace('{sheet}', this.common.markPage) : '';
		},
		uploadBase() {
			return `api/uploads/${this.uploadId}`;
		},
		settingsQuery() {
			return 'settings=' + this.settingsMode;
		},
	},

	async mounted() {
		try {
			const [settings, uploads] = await Promise.all([api('GET', 'api/settings'), api('GET', 'api/uploads')]);
			this.applySettings(settings);
			this.applyUploads(uploads);
			const params = new URLSearchParams(location.search);
			const wanted = Number(params.get('upload'));
			this.uploadId = (this.uploads.find((u) => u.id === wanted) || this.uploads[0] || {}).id ?? null;
			this.settingsMode = params.get('settings') === 'current' ? 'current' : 'snapshot';
			if (!this.uploads.length && !location.hash) this.tab = 'upload';
			await this.loadSamples();
			this.loaded = true;
			await nextTick();
			this.$watch(() => [json(this.common), this.elementsJson], () => this.dirtySettings && this.scheduleSave());
			this.$watch(() => json(this.archive.common), () => this.dirtyArchive && this.scheduleSave());
			this.$watch(() => `${this.common.date}|${this.common.dataAnalize}`, () => (this.datesToCheck = false));
		} catch (e) {
			if (e instanceof AuthError) return location.replace('login');
			this.save.state = 'error';
			this.save.error = 'не удалось загрузить данные (' + e.message + '), обновите страницу';
		}
		window.addEventListener('beforeunload', (e) => {
			if (!this.dirty || this.leaving) return;
			e.preventDefault();
			e.returnValue = '';
		});
		window.addEventListener('online', () => this.save.state === 'error' && this.flushSave());
		// вкладка, к которой вернулись, перечитывает то, что могли поменять в другой
		document.addEventListener('visibilitychange', () => {
			if (document.visibilityState !== 'visible') return;
			// вошли в другой вкладке или связь вернулась — досохраняем, не дожидаясь новой правки
			if (this.save.state === 'error') this.flushSave();
			this.refresh();
		});
		onApiOk = () => (this.sessionExpired = false);
		window.addEventListener('hashchange', () => (this.tab = tabFromHash()));
		// переключатель анализов в шапке (<details>): закрывается щелчком мимо и Escape
		document.addEventListener('click', (e) => {
			const apps = document.getElementById('apps');
			if (apps?.open && !apps.contains(e.target)) apps.open = false;
		});
		document.addEventListener('keydown', (e) => {
			// Ctrl+Z, пока видно уведомление с «Вернуть»: до кнопки с клавиатуры далеко. В полях — их собственная отмена
			if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && this.toast?.undo && !e.target.closest?.('input, textarea, select')) {
				e.preventDefault();
				this.toast.undo();
				return;
			}
			const apps = document.getElementById('apps');
			if (e.key !== 'Escape' || !apps?.open) return;
			apps.open = false;
			apps.querySelector('summary').focus();
		});
		// ссылки шапки (другой анализ, все анализы) — через сохранение и окно страницы, а не системное окно браузера
		document.addEventListener('click', (e) => {
			const link = e.target.closest?.('.topbar a[href]');
			if (!link || e.ctrlKey || e.metaKey || e.shiftKey || link.target === '_blank') return;
			e.preventDefault();
			this.leaveTo(link.href);
		});
		// файл, брошенный мимо зоны загрузки, браузер иначе откроет вместо страницы
		const isFileDrag = (e) => e.dataTransfer && Array.from(e.dataTransfer.types || []).includes('Files');
		window.addEventListener('dragover', (e) => isFileDrag(e) && e.preventDefault());
		// файл, брошенный на любую вкладку, загружается так же, как в зону загрузки
		window.addEventListener('drop', (e) => {
			if (!isFileDrag(e)) return;
			e.preventDefault();
			this.dropOver = false;
			if (this.tab !== 'upload') this.setTab('upload');
			this.onDrop(e);
		});
	},

	methods: {
		applySettings(s) {
			if (s.headerDefaults) this.headerDefaults = s.headerDefaults;
			this.common = s.common;
			this.commonRev = s.commonRev;
			this.arrDiagram = s.elements.map(withId);
			this.elementsRev = s.elementsRev;
			this.saved.common = json(this.common);
			this.saved.elements = this.elementsJson;
		},
		applyUploads(data) {
			this.uploads = data.uploads;
			this.keep = { keepDays: data.keepDays, keepMb: data.keepMb };
		},
		// Ошибка не всплывает: вместо вечного «Читаю файл…» — текст и «Повторить»
		async loadSamples() {
			this.loadError = '';
			try {
				await this.fetchSamples();
				// другая загрузка или режим — карточки закрываются; та же — раскрытые значения пересчитываются
				const key = `${this.uploadId}:${this.settingsMode}`;
				if (key !== this.cardsKey) {
					this.cardsKey = key;
					this.openRows = new Set();
					this.cardOpen = new Set();
					this.outsideOpen = new Set();
					this.cardValues = {};
					this.editing = { row: null, part: '' };
				} else this.loadValuesOf(this.samples.filter((s) => this.openRows.has(s.row)));
				// счёт двигают загрузка Excel и год в дате отчёта — перечитываем вместе с пробами
				await this.loadCounter();
			} catch (e) {
				if (e instanceof AuthError) this.sessionExpired = true;
				this.loadError = 'Не удалось открыть загрузку: ' + e.message;
			}
		},
		retryLoad() {
			this.loadSamples();
		},
		// «Обновить данные» после конфликта: значения с сервера без перезагрузки страницы
		async reloadData() {
			try {
				const [settings, uploads] = await Promise.all([api('GET', 'api/settings'), api('GET', 'api/uploads')]);
				this.applySettings(settings);
				this.applyUploads(uploads);
				this.archive = { id: null, common: {}, rev: 0, saved: '' };
				Object.assign(this.save, { conflict: '', error: '', state: 'idle' });
				if (!this.selectedUpload) return this.uploadGone('Открытую загрузку удалили. Открыта последняя');
				await this.loadSamples();
				if (this.dirtyMarks.size) await this.flushSave();
				this.say('Данные обновлены');
			} catch (e) {
				if (e instanceof AuthError) this.sessionExpired = true;
				this.showToast('Не обновлено: ' + e.message);
			}
		},
		async fetchSamples() {
			const id = this.uploadId;
			if (!id) {
				this.sampleData = null;
				return;
			}
			let data;
			try {
				data = await api('GET', `api/uploads/${id}/samples?${this.settingsQuery}`);
			} catch (e) {
				if (e.status === 404) return this.uploadGone(e.message);
				throw e;
			}
			this.setSampleCount(id, data.upload.sampleCount);
			if (id !== this.uploadId) return;
			for (const s of data.samples) {
				if (!this.dirtyMarks.has(s.mark)) this.sampleFields[s.mark] = Object.fromEntries(SAMPLE_FIELDS.map((f) => [f, s[f]]));
			}
			// несохранённую правку архива не затираем данными с сервера
			if (data.snapshotCommon && !(this.archive.id === id && this.dirtyArchive)) {
				const common = archiveCommon(data.snapshotCommon);
				this.archive = { id, common, rev: data.snapshotRev, saved: json(common) };
			}
			this.sampleData = data;
		},
		async loadCounter() {
			const { year, next } = await api('GET', 'api/counter');
			const editing = this.counter.input !== String(this.counter.next) && year === this.counter.year;
			Object.assign(this.counter, { year, next }, editing ? {} : { input: String(next), error: '' });
		},
		async renumberSamples() {
			if (this.renumber.busy) return;
			const first = reportNumber(this.renumber.input);
			if (!first) {
				this.renumber.error = NUMBER_TEXT;
				return;
			}
			this.renumber.error = '';
			// как на сервере: одна маркировка — один номер, удалённые не нумеруются
			const count = new Set(this.samples.map((s) => s.mark)).size;
			const number = (n) => `${String(n).padStart(3, '0')}-${String(this.counter.year).slice(-2)}`;
			this.renumber.busy = true;
			const taken = await this.takenWarning(first, first + count - 1, this.uploadId);
			this.renumber.busy = false;
			if (!(await this.ask({
				title: 'Перенумеровать пробы?',
				text: `Пробы этой загрузки получат номера с ${number(first)} по ${number(first + count - 1)}. Номера, поправленные вручную, тоже заменятся.`,
				warning: taken, ok: 'Перенумеровать', danger: !!taken,
			}))) return;
			this.renumber.busy = true;
			try {
				if (!(await this.saveNow())) throw new Error('сначала нужно сохранить изменения: ' + this.save.error);
				const range = await api('POST', `${this.uploadBase}/renumber`, { first });
				this.renumber.input = '';
				await this.loadSamples();
				this.say(`Пробы перенумерованы с ${number(range.first)} по ${number(range.last)}`);
			} catch (e) {
				if (e instanceof AuthError) this.sessionExpired = true;
				this.renumber.error = 'Не перенумеровано: ' + e.message;
			} finally {
				this.renumber.busy = false;
			}
		},
		// Текст о уже выданных номерах диапазона или '' — если повторов нет или проверить не удалось
		async takenWarning(from, to, exclude = null) {
			try {
				const q = `year=${this.counter.year}&from=${from}&to=${Math.min(to, 99999)}` + (exclude ? `&exclude=${exclude}` : '');
				const { count, taken } = await api('GET', 'api/numbers/taken?' + q);
				if (!count) return '';
				const list = taken.map((t) => `${t.number} (${t.name}, ${this.formatTime(t.uploadedAt)})`).join(', ');
				return `Внимание: ${count === 1 ? 'номер уже выдавался' : 'номера уже выдавались'} — ${list}${count > taken.length ? ` и ещё ${count - taken.length}` : ''}. Клиенты получат повторяющиеся номера отчётов.`;
			} catch (e) {
				return '';
			}
		},
		async uploadGone(message) {
			this.showToast(message);
			this.applyUploads(await api('GET', 'api/uploads'));
			this.uploadId = this.uploads.length ? this.uploads[0].id : null;
			this.settingsMode = 'snapshot';
			this.updateUrl();
			await this.loadSamples();
		},
		async refresh() {
			if (!this.loaded || this.dirty) return;
			try {
				const [settings, uploads] = await Promise.all([api('GET', 'api/settings'), api('GET', 'api/uploads')]);
				if (this.dirty) return;
				if (settings.commonRev !== this.commonRev || settings.elementsRev !== this.elementsRev) this.applySettings(settings);
				this.applyUploads(uploads);
				if (!this.selectedUpload) return this.uploadGone('Открытую загрузку удалили. Открыта последняя');
				await this.loadSamples();
			} catch (e) {
				if (e instanceof AuthError) this.sessionExpired = true;
			}
		},
		updateUrl() {
			const params = new URLSearchParams();
			if (this.isArchive) params.set('upload', this.uploadId);
			if (this.isArchive && this.settingsMode === 'current') params.set('settings', 'current');
			const query = params.toString();
			history.replaceState(null, '', location.pathname + (query ? '?' + query : '') + (this.tab === 'history' ? '' : '#' + this.tab));
		},
		setTab(tab) {
			this.tab = tab;
			this.updateUrl();
		},
		goTab(index) {
			const next = TABS.at(index);
			this.setTab(next);
			nextTick(() => this.$refs['tab-' + next]?.focus());
		},
		focusUploadTitle() {
			nextTick(() => document.getElementById('upload-title')?.focus());
		},
		switchTab(dir) {
			const next = TABS[(TABS.indexOf(this.tab) + dir + TABS.length) % TABS.length];
			this.setTab(next);
			nextTick(() => this.$refs['tab-' + next]?.focus());
		},
		async selectUpload(id) {
			if (!(await this.saveNow())) {
				this.showToast('Сначала нужно сохранить правки: ' + this.save.error);
				return;
			}
			if (id === this.uploadId && this.sampleData) return;
			if (this.archiveBlocked) Object.assign(this.save, { conflict: '', error: '', state: 'idle' });
			this.uploadId = id;
			this.settingsMode = 'snapshot';
			this.sampleFields = {};
			this.sampleData = null;
			this.showDeleted = false;
			this.updateUrl();
			await this.loadSamples();
			// на узком экране пробы под списком загрузок: без прокрутки кажется, что ничего не произошло
			if (matchMedia('(max-width: 760px)').matches) nextTick(() => document.getElementById('upload-title')?.scrollIntoView({ block: 'start' }));
		},
		async setSettingsMode(mode, event) {
			if (!(await this.saveNow())) {
				this.showToast('Сначала нужно сохранить правки: ' + this.save.error);
				// Vue не перерисует радиокнопку: settingsMode не менялся
				if (event) document.querySelector(`input[name="settings-mode"][value="${this.settingsMode}"]`).checked = true;
				return;
			}
			this.settingsMode = mode;
			this.updateUrl();
			await this.loadSamples();
		},
		async deleteUpload() {
			const upload = this.selectedUpload;
			if (!upload || !(await this.ask({ title: `Удалить загрузку «${upload.name}»?`, text: 'Вместе с ней удалятся правки её проб.', ok: 'Удалить', danger: true }))) return;
			try {
				await api('DELETE', `api/uploads/${upload.id}`);
				this.applyUploads(await api('GET', 'api/uploads'));
				this.say(`Загрузка ${upload.name} удалена`);
				await this.selectUpload(this.uploads[0].id);
				this.focusUploadTitle();
			} catch (e) {
				if (e instanceof AuthError) this.sessionExpired = true;
				this.showToast('Не удалено: ' + e.message);
			}
		},

		setSampleCount(id, count) {
			const upload = this.uploads.find((u) => u.id === id);
			if (upload) upload.sampleCount = count;
		},
		// Удаление сразу уходит на сервер; uploadId запоминается, чтобы «Вернуть» сработало,
		// даже если специалист уже открыл другую загрузку
		async deleteSample(sample) {
			const uploadId = this.uploadId, visibleIndex = this.visibleSamples.indexOf(sample);
			const label = sample.mark || 'стр. ' + sample.row;
			try {
				const { sampleCount } = await api('POST', `api/uploads/${uploadId}/samples/${sample.row}/delete`, { mark: sample.mark });
				this.setSampleCount(uploadId, sampleCount);
				this.markDeleted(uploadId, sample, true);
				// соседняя карточка из видимых под фильтром; нет её — поиск или «Показать удалённые»
				const visible = this.visibleSamples, next = visible[Math.min(visibleIndex, visible.length - 1)];
				nextTick(() => (document.getElementById(next ? 'open-' + next.row : 'sample-search') || document.getElementById('toggle-deleted'))?.focus());
				this.showToast(`Проба ${label} удалена`, () => {
					this.toast = null;
					this.restoreSample(sample, uploadId);
				});
			} catch (e) {
				if (e instanceof AuthError) this.sessionExpired = true;
				this.showToast('Не удалено: ' + e.message);
			}
		},
		async restoreSample(sample, uploadId = this.uploadId) {
			const label = sample.mark || 'стр. ' + sample.row;
			try {
				const { sampleCount } = await api('POST', `api/uploads/${uploadId}/samples/${sample.row}/restore`, { mark: sample.mark });
				this.setSampleCount(uploadId, sampleCount);
				if (this.markDeleted(uploadId, sample, false)) {
					nextTick(() => (document.getElementById('open-' + sample.row) || document.getElementById('toggle-deleted'))?.focus());
				}
				this.say(`Проба ${label} возвращена`);
			} catch (e) {
				if (e instanceof AuthError) this.sessionExpired = true;
				this.showToast('Не возвращено: ' + e.message);
			}
		},
		// Список проб мог перечитаться, пока шёл запрос: ищем пробу заново по строке и маркировке
		markDeleted(uploadId, sample, deleted) {
			if (uploadId !== this.uploadId) return false;
			const found = this.allSamples.find((s) => s.row === sample.row && s.mark === sample.mark);
			if (found) found.deleted = deleted;
			return !!found;
		},

		chipKind(status) {
			return { ok: 'ok', high: 'warn', low: 'warn', below: 'quiet', nodata: 'empty' }[status] || 'bad';
		},
		rangeBad(item) {
			const min = String(item.min ?? '').trim(), max = String(item.max ?? '').trim();
			return !!min && !!max && NUMBER.test(min) && NUMBER.test(max) && Number(min.replace(',', '.')) > Number(max.replace(',', '.'));
		},
		// то, из-за чего отчёт напишет «ошибка в настройках» (те же условия, что computeDia), и пустой столбец
		// field — id поля строки, куда ведёт ссылка из списка ошибок
		rowProblems(item) {
			const problems = [];
			const add = (field, text) => problems.push({ field, text });
			if (!String(item.col ?? '').trim()) add('col', 'нужен столбец');
			if (!String(item.max ?? '').trim()) add('max', 'нужен максимум');
			else if (!this.isNum(item.max)) add('max', 'максимум — не число');
			if (!this.isNum(item.min)) add('min', 'минимум — не число');
			if (this.rangeBad(item)) add('min', 'минимум больше максимума');
			if (!this.isNum(item.factor)) add('factor', 'множитель — не число');
			if (!this.isDigits(item.digits)) add('digits', 'знач. цифр — целое от 1 до 15 или пусто');
			return problems;
		},
		focusProblem(p) {
			document.getElementById(p.field + '-' + p.id)?.focus();
		},
		isNum(v) {
			return v === '' || v == null || NUMBER.test(String(v));
		},
		isDate(v) {
			const m = DATE.exec(String(v ?? '').trim());
			if (!String(v ?? '').trim()) return true;
			if (!m) return false;
			const d = new Date(Date.UTC(+m[3], m[2] - 1, +m[1]));
			return d.getUTCDate() === +m[1] && d.getUTCMonth() === m[2] - 1;
		},
		dateHint(v, required) {
			if (!this.isDate(v)) return 'Нужна дата вида 28.11.2026';
			return required && !String(v ?? '').trim() ? 'Пусто — в PDF дата отчёта будет пустой' : '';
		},
		setToday() {
			const d = new Date();
			const pad = (n) => String(n).padStart(2, '0');
			this.common.date = `${pad(d.getDate())}.${pad(d.getMonth() + 1)}.${d.getFullYear()}`;
		},
		labelOf(item) {
			return this.labels[`${item.page}!${String(item.col ?? '').trim().toUpperCase()}`] || '';
		},
		clearFilter() {
			this.filter.query = '';
			this.filter.kind = 'all';
			nextTick(() => document.getElementById('sample-search')?.focus());
		},
		// Chrome на компьютере открывает календарь только по значку — открываем по щелчку на всё поле
		openPicker(e) {
			if (e.target.readOnly || e.target.disabled) return;
			try {
				e.target.showPicker();
			} catch (err) {}
		},
		// календарь браузера работает с гггг-мм-дд, в данных и отчёте — дд.мм.гггг
		toIsoDate(v) {
			const m = /^\s*(\d{2})\.(\d{2})\.(\d{4})\s*$/.exec(String(v ?? ''));
			return m ? `${m[3]}-${m[2]}-${m[1]}` : '';
		},
		fromIsoDate(v) {
			const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(v ?? ''));
			return m ? `${m[3]}.${m[2]}.${m[1]}` : '';
		},
		// на странице коротко, полный текст — в подсказке; PDF печатает полный
		shortStatus(v) {
			if (v.status === 'nodata') return 'нет данных';
			if (v.status === 'invalid') return 'ошибка настроек';
			if (v.status === 'below') return '< предела';
			return v.statusText;
		},
		shownValue(v) {
			return v.status === 'nodata' ? '—' : v.status === 'invalid' ? '' : v.display;
		},
		isDigits(v) {
			return v === '' || v == null || /^(?:[1-9]|1[0-5])$/.test(String(v));
		},
		plain(name) {
			return String(name || '').replace(/<[^>]*>/g, '') || 'элемент';
		},
		plainName(name) {
			return tagsToChars(name).replace(/<[^>]*>/g, '');
		},
		formatTime(iso) {
			const date = new Date(iso);
			const year = date.getFullYear() === new Date().getFullYear() ? undefined : 'numeric';
			return date.toLocaleString('ru-RU', { day: 'numeric', month: 'long', year, hour: '2-digit', minute: '2-digit' });
		},
		samplesText(n) {
			return `${n} ${SAMPLE_WORDS[PLURAL.select(n)]}`;
		},
		say(text) {
			this.announce = '';
			nextTick(() => (this.announce = text));
		},

		touchSample(mark) {
			this.dirtyMarks.add(mark);
			this.scheduleSave();
		},
		toggleAll() {
			const include = !this.allIncluded;
			for (const s of this.visibleSamples) {
				if (!s.mark) continue;
				this.sampleFields[s.mark].include = include;
				this.dirtyMarks.add(s.mark);
			}
			this.scheduleSave();
		},

		scheduleSave() {
			if (this.save.state !== 'error') this.save.state = 'saving';
			clearTimeout(this.save.timer);
			this.save.timer = setTimeout(() => this.flushSave(), SAVE_DELAY_MS);
		},
		// Один запрос за раз; уходит только изменённое. Правки, сделанные во время запроса, уходят следующим
		async flushSave() {
			clearTimeout(this.save.timer);
			this.save.timer = null;
			if (this.save.pending) {
				this.save.queued = true;
				return this.save.pending;
			}
			const commonJson = json(this.common), elementsJson = this.elementsJson;
			const body = {};
			if (commonJson !== this.saved.common) Object.assign(body, { common: JSON.parse(commonJson), commonRev: this.commonRev });
			if (elementsJson !== this.saved.elements) Object.assign(body, { elements: JSON.parse(elementsJson), elementsRev: this.elementsRev });
			this.dirtyMarks.delete('');
			const sent = new Map([...this.dirtyMarks].map((mark) => [mark, json(this.sampleFields[mark])]));
			const uploadId = this.uploadId;
			// разошедшаяся с другой вкладкой часть не отправляется до «Обновить данные», остальное — да
			const conflict = this.save.conflict;
			if (conflict === 'common' || conflict === 'elements') {
				delete body.common;
				delete body.elements;
			}
			const archive = this.dirtyArchive && conflict !== 'archiveCommon' && conflict !== 'current' ? this.archive : null;
			const archiveJson = json(this.archive.common);
			if (!body.common && !body.elements && !sent.size && !archive) {
				if (this.save.state === 'saving' || this.save.state === 'error') this.save.state = this.save.conflict ? 'error' : 'saved';
				return;
			}
			this.save.state = 'saving';
			this.save.pending = (async () => {
				let conflict = null;
				if (body.common || body.elements) {
					try {
						const revs = await api('PUT', 'api/settings', body);
						this.commonRev = revs.commonRev;
						this.elementsRev = revs.elementsRev;
						if (body.common) this.saved.common = commonJson;
						if (body.elements) this.saved.elements = elementsJson;
					} catch (e) {
						if (!(e instanceof ConflictError)) throw e;
						conflict = e;
					}
				}
				if (sent.size) {
					const edits = [...sent.keys()].map((mark) => ({ mark, ...this.sampleFields[mark] }));
					await api('PATCH', `api/uploads/${uploadId}/samples`, { edits });
					for (const [mark, sentJson] of sent) if (json(this.sampleFields[mark]) === sentJson) this.dirtyMarks.delete(mark);
				}
				if (archive) {
					const { rev } = await api('PUT', `api/uploads/${archive.id}/common`, { common: JSON.parse(archiveJson), rev: archive.rev });
					archive.rev = rev;
					archive.saved = archiveJson;
				}
				if (conflict) throw conflict;
				// пороги и поиск проб меняют список и итоги; поиск проб — ещё и число проб текущей загрузки.
				// Правки уже на сервере: сбой перечитывания не делает их несохранёнными
				if (body.common || body.elements) await this.loadSamples();
				if (body.common) await api('GET', 'api/uploads').then((data) => this.applyUploads(data)).catch(() => {});
			})()
				.then(() => {
					this.save.retry = 0;
					this.sessionExpired = false;
					if (this.save.conflict) this.save.state = 'error';
					else if (!this.save.queued && !this.save.timer) {
						this.save.state = 'saved';
						this.say('Изменения сохранены');
					}
				})
				.catch((e) => {
					this.save.state = 'error';
					if (e instanceof ConflictError) {
						this.save.conflict = e.part || 'common';
						this.save.error = e.message;
					} else if (FINAL_STATUSES.includes(e.status)) {
						this.save.error = e.message;
					} else if (e instanceof AuthError) {
						this.sessionExpired = true;
						this.save.error = 'сессия закончилась. Войдите снова в новой вкладке, правки сохранятся';
					} else if (e.status === 404) {
						// загрузку удалили в другой вкладке или автоочистка: правкам некуда сохраниться
						this.dirtyMarks.clear();
						if (archive) archive.saved = json(archive.common);
						this.save.state = 'idle';
						this.save.error = '';
						this.uploadGone(e.message);
						return;
					} else {
						const delay = RETRY_S[Math.min(this.save.retry, RETRY_S.length - 1)];
						this.save.retry++;
						this.save.error = `${e.message}, повторю через ${delay} с`;
						clearTimeout(this.save.timer);
						this.save.timer = setTimeout(() => this.flushSave(), delay * 1000);
					}
					this.say('Не сохранено: ' + this.save.error);
				})
				.finally(() => {
					this.save.pending = null;
				});
			await this.save.pending;
			if (this.save.queued) {
				this.save.queued = false;
				return this.flushSave();
			}
		},
		// Сохраняет всё несохранённое прямо сейчас; false — если сохранить не удалось
		// при конфликте разошедшаяся часть ждёт «Обновить данные» и не мешает PDF, выгрузке и переходам
		async saveNow() {
			const pending = () => this.dirtyMarks.size || this.save.timer || this.save.pending
				|| (this.dirtySettings && !this.settingsBlocked) || (this.dirtyArchive && !this.archiveBlocked);
			for (let i = 0; i < 5 && pending(); i++) {
				await this.flushSave();
				if (this.save.state === 'error' && !this.save.conflict) return false;
			}
			if (this.save.conflict) return !pending();
			return this.save.state !== 'error';
		},

		// окно открываем сразу в обработчике клика, иначе браузер заблокирует его как всплывающее
		async openPdf(url, busyKey) {
			// кнопки на время работы aria-disabled, а не disabled: фокус остаётся, повтор гасим здесь
			if (this.pdf.busy) return;
			this.pdf.error = '';
			const win = window.open('', '_blank');
			if (win) win.document.title = win.document.body.textContent = 'Готовлю отчёт…';
			this.pdf.busy = busyKey;
			try {
				if (!(await this.saveNow())) {
					if (win) win.close();
					this.pdf.error = 'PDF не открыт: изменения не сохранились (' + this.save.error + ')';
					return;
				}
				// адрес страницы относительный, а новое окно — about:blank: считаем от адреса этой страницы
				if (win) win.location.replace(new URL(`${url}?${this.settingsQuery}&v=${Date.now()}`, location.href).href);
				else this.pdf.error = 'Браузер заблокировал новое окно. Разрешите всплывающие окна для этого сайта';
			} finally {
				this.pdf.busy = '';
			}
		},
		openSamplePdf(s) {
			this.openPdf(`${this.uploadBase}/samples/${s.row}/pdf`, 'one:' + s.row);
		},
		openAllPdf() {
			this.openPdf(`${this.uploadBase}/pdf`, 'all');
		},
		async downloadZip() {
			if (this.pdf.busy) return;
			this.pdf.error = '';
			this.pdf.busy = 'zip';
			try {
				if (!(await this.saveNow())) {
					this.pdf.error = 'ZIP не собран: изменения не сохранились (' + this.save.error + ')';
					return;
				}
				const abort = new AbortController();
				const timer = setTimeout(() => abort.abort(), LONG_TIMEOUT_MS);
				const res = await fetch(`${this.uploadBase}/zip?${this.settingsQuery}&v=${Date.now()}`, { signal: abort.signal })
					.catch(() => {
						throw new Error(abort.signal.aborted ? 'сервер не отвечает' : 'нет связи с сервером');
					})
					.finally(() => clearTimeout(timer));
				if (res.status === 401) throw new AuthError('сессия закончилась');
				// сервер отвечает JSON { message } или текстом — показываем только сам текст
				if (!res.ok) {
					const text = await res.text();
					let message = text;
					try {
						message = JSON.parse(text).message || text;
					} catch (e) {}
					throw new Error(message);
				}
				const link = Object.assign(document.createElement('a'), {
					href: URL.createObjectURL(await res.blob()),
					download: fileNameFrom(res, 'Отчеты.zip'),
				});
				link.click();
				setTimeout(() => URL.revokeObjectURL(link.href), 60000);
				this.say('ZIP готов');
			} catch (e) {
				if (e instanceof AuthError) this.sessionExpired = true;
				this.pdf.error = 'ZIP не собран: ' + (e.message || 'нет связи с сервером');
			} finally {
				this.pdf.busy = '';
			}
		},

		// Пробы загрузки, с которой сравниваем: ★ — тот же заказчик
		async loadCompareSamples() {
			const id = this.compare.uploadId;
			this.compare.loading = true;
			this.compare.error = '';
			try {
				const data = await api('GET', `api/uploads/${id}/samples?settings=snapshot`);
				if (this.compare.uploadId === id) this.compare.samples = data.samples;
			} catch (e) {
				if (e instanceof AuthError) this.sessionExpired = true;
				this.compare.error = 'Пробы загрузки не прочитаны: ' + e.message;
			} finally {
				this.compare.loading = false;
			}
		},
		pickCompareUpload(id) {
			this.compare.uploadId = id;
			this.compare.samples = [];
			const fields = this.sampleFields[this.editingSample.mark];
			if (fields.compareMark) this.setCompare('');
			if (id) this.loadCompareSamples();
		},
		setCompare(mark, sample = this.editingSample) {
			const fields = this.sampleFields[sample.mark];
			fields.compareUpload = mark ? String(this.compare.uploadId) : '';
			fields.compareMark = mark;
			this.touchSample(sample.mark);
			if (this.openRows.has(sample.row)) this.loadValuesOf([sample]);
		},
		clearCompare(sample) {
			this.setCompare('', sample);
			this.say('Сравнение убрано, ' + sample.mark);
		},
		// «1М18.11.2026 Клиент 10 — загрузка Ноябрь.xlsx от 18 нояб.»; загрузки нет — предупреждение
		compareText(sample) {
			const fields = this.sampleFields[sample.mark];
			const upload = this.uploads.find((u) => String(u.id) === String(fields.compareUpload));
			if (!upload) return `${fields.compareMark} — загрузку удалили, в PDF сравнения не будет`;
			return `${fields.compareMark} — загрузка ${upload.name} · ${this.formatTime(upload.uploadedAt)}`;
		},
		startComment(sample) {
			this.editing = { row: sample.row, part: 'comment' };
			nextTick(() => document.getElementById('comment-' + sample.row)?.focus());
		},
		startCompare(sample) {
			this.editing = { row: sample.row, part: 'compare' };
			this.compare = { uploadId: this.sampleFields[sample.mark].compareUpload || '', samples: [], loading: false, error: '' };
			if (this.compare.uploadId) this.loadCompareSamples();
			nextTick(() => document.getElementById('compare-upload-' + sample.row)?.focus());
		},
		stopEditing() {
			const row = this.editing.row;
			this.editing = { row: null, part: '' };
			nextTick(() => document.getElementById('card-' + row)?.closest('.sample-card')?.querySelector('.card-line .link-btn')?.focus());
		},
		toggleCard(sample) {
			if (this.cardOpen.has(sample.row)) this.cardOpen.delete(sample.row);
			else this.cardOpen.add(sample.row);
		},
		toggleOutside(sample) {
			if (this.outsideOpen.has(sample.row)) this.outsideOpen.delete(sample.row);
			else this.outsideOpen.add(sample.row);
		},
		async toggleValues(sample) {
			if (this.openRows.has(sample.row)) {
				this.openRows.delete(sample.row);
				return;
			}
			this.openRows.add(sample.row);
			await this.loadValuesOf([sample]);
		},
		async expandAll() {
			const list = this.visibleSamples.filter((s) => !this.openRows.has(s.row));
			for (const s of this.visibleSamples) this.cardOpen.add(s.row);
			for (const s of list) this.openRows.add(s.row);
			await this.loadValuesOf(list);
			this.say('Раскрыты значения проб: ' + this.visibleSamples.length);
		},
		collapseAll() {
			this.openRows = new Set();
			this.cardOpen = new Set();
		},
		// Значения проб с сервера, не больше трёх запросов разом: «Раскрыть все» на 200 проб не забивает сервер
		async loadValuesOf(samples) {
			if (!samples.length) return;
			if (!(await this.saveNow())) {
				for (const s of samples) this.cardValues[s.row] = { loading: false, error: 'Изменения не сохранились (' + this.save.error + ')' };
				return;
			}
			const uploadId = this.uploadId, query = this.settingsQuery, queue = [...samples];
			for (const s of samples) this.cardValues[s.row] = { ...(this.cardValues[s.row] || {}), loading: true, error: '' };
			const worker = async () => {
				for (let s = queue.shift(); s; s = queue.shift()) {
					try {
						const data = await api('GET', `api/uploads/${uploadId}/samples/${s.row}/values?${query}`);
						if (uploadId !== this.uploadId) return;
						this.cardValues[s.row] = { loading: false, error: '', rows: data.values, previous: data.previous, compareMissing: data.compareMissing };
					} catch (e) {
						if (e instanceof AuthError) this.sessionExpired = true;
						this.cardValues[s.row] = { loading: false, error: 'Не удалось посчитать: ' + e.message };
					}
				}
			};
			await Promise.all([worker(), worker(), worker()]);
		},

		onPick(e) {
			const file = e.target.files[0];
			e.target.value = '';
			if (file && !this.upload.busy) this.sendExcel(file);
		},
		onDrop(e) {
			this.dropOver = false;
			this.drag.over = null;
			const files = e.dataTransfer.files;
			if (files.length > 1) this.showToast(`Перетащили файлов: ${files.length}. Загружаю только первый — ${files[0].name}`);
			if (files[0] && !this.upload.busy) this.sendExcel(files[0]);
		},
		async sendExcel(file) {
			this.upload.error = '';
			this.upload.labelChanges = [];
			if (!/\.xlsx$/i.test(file.name)) {
				this.upload.error = `«${file.name}» не подходит: нужен файл Excel с расширением .xlsx`;
				return;
			}
			if (file.size > 5 * 1024 * 1024) {
				this.upload.error = `«${file.name}» больше 5 МБ. Удалите из книги картинки и лишние листы и загрузите снова`;
				return;
			}
			// номер уходит с файлом, только если его поменяли: иначе сервер берёт счёт как есть,
			// и устаревшее поле в другом окне не выдаст номера повторно
			const changed = this.counter.input.trim() !== String(this.counter.next);
			const first = reportNumber(this.counter.input);
			if (changed && !first) {
				this.counter.error = NUMBER_TEXT;
				this.upload.error = 'Файл не загружен: ' + NUMBER_TEXT.toLowerCase();
				return;
			}
			this.counter.error = '';
			if (changed) {
				const taken = await this.takenWarning(first, 99999);
				if (taken && !(await this.ask({ title: `Загрузить файл с первым № ${first}?`, text: 'Такие номера уже выдавались.', warning: taken, ok: 'Всё равно загрузить', danger: true }))) return;
			}
			const hadUploads = this.uploads.length > 0;
			this.upload.busy = true;
			this.upload.name = file.name;
			try {
				if (!(await this.saveNow())) throw new Error('сначала нужно сохранить изменения: ' + this.save.error);
				const data = await api('POST', 'api/uploads', new Blob([file], { type: XLSX_TYPE }), {
					'Content-Type': XLSX_TYPE,
					'X-File-Name': encodeURIComponent(file.name),
					...(changed ? { 'X-First-Number': String(first) } : {}),
				}, LONG_TIMEOUT_MS);
				this.applyUploads(await api('GET', 'api/uploads'));
				await this.selectUpload(data.upload.id);
				// счёт ушёл за выданные номера: поле показывает его, а не введённое
				this.counter.input = String(this.counter.next);
				this.datesToCheck = hadUploads;
				this.upload.labelChanges = data.labelChanges || [];
				this.setTab('history');
				this.focusUploadTitle();
				this.say(`Файл ${file.name} загружен, проб: ${this.samples.length}`
					+ (this.upload.labelChanges.length ? '. Внимание: подписи столбцов изменились' : ''));
				if (data.removed) this.showToast(`Автоочистка удалила старых загрузок: ${data.removed}`);
			} catch (e) {
				if (e instanceof AuthError) this.sessionExpired = true;
				this.upload.error = 'Файл не загружен: ' + e.message;
			} finally {
				this.upload.busy = false;
			}
		},

		addRow() {
			const name = this.newName.trim();
			if (!name) return;
			const last = this.arrDiagram[this.arrDiagram.length - 1] || {};
			this.arrDiagram.push(withId({
				// столбец и максимум пустые: до настройки элемент — «ошибка настроек», а не чужие числа из B4
				name, page: last.page || 'Results', col: '', row: last.row || '4', factor: '1',
				unit: last.unit || 'мг/л', min: '0', max: '', ocean: '', digits: '', kind: '',
			}));
			this.newName = '';
			const id = this.arrDiagram[this.arrDiagram.length - 1]._id;
			nextTick(() => document.getElementById('col-' + id)?.focus());
		},
		// Раздел — заголовок группы в PDF; добавляется в конец, на место его ставят перетаскиванием
		addSection() {
			const name = this.newName.trim();
			if (!name) return;
			this.arrDiagram.push(withId({ name, page: '', col: '', row: '', factor: '', unit: '', min: '', max: '', ocean: '', digits: '', kind: 'section' }));
			this.newName = '';
			const id = this.arrDiagram[this.arrDiagram.length - 1]._id;
			nextTick(() => document.getElementById('handle-' + id)?.focus());
			this.say(`Раздел ${name} добавлен в конец списка`);
		},
		exportElements() {
			const day = new Date().toISOString().slice(0, 10).replaceAll('-', '_');
			const link = Object.assign(document.createElement('a'), {
				href: URL.createObjectURL(new Blob([JSON.stringify(this.arrDiagram.map(withoutId), null, '\t')], { type: 'application/json' })),
				download: `пороги_${day}.json`,
			});
			link.click();
			setTimeout(() => URL.revokeObjectURL(link.href), 60000);
		},
		// Пороги из файла заменяют текущие целиком; «Вернуть» в уведомлении откатывает замену
		async importElements(e) {
			const file = e.target.files[0];
			e.target.value = '';
			if (!file) return;
			try {
				if (file.size > MAX_IMPORT_BYTES) throw new Error('файл больше 1 МБ');
				const list = JSON.parse(await file.text());
				if (!Array.isArray(list) || !list.length || list.length > 500 || !list.every((d) => d && typeof d === 'object' && typeof d.name === 'string')) {
					throw new Error('нужен список элементов, как в «Скачать пороги»');
				}
				const now = this.arrDiagram.length;
				if (!(await this.ask({ title: 'Заменить пороги?', text: `Все ${now} строк порогов заменятся на ${list.length} из файла «${file.name}». Вернуть можно кнопкой в уведомлении.`, ok: 'Заменить' }))) return;
				const before = this.arrDiagram;
				this.arrDiagram = list.map((d) => withId(Object.fromEntries(Object.entries(d).map(([k, v]) => [k, v == null ? '' : String(v)]))));
				this.showToast(`Загружено строк: ${list.length}`, () => {
					this.arrDiagram = before;
					this.toast = null;
				});
			} catch (err) {
				this.showToast('Пороги не загружены: ' + (err instanceof SyntaxError ? 'файл не JSON' : err.message));
			}
		},
		removeRow(index) {
			const [row] = this.arrDiagram.splice(index, 1);
			const neighbour = this.arrDiagram[index] || this.arrDiagram[index - 1];
			nextTick(() => (neighbour ? document.getElementById('handle-' + neighbour._id) : this.$refs.newName)?.focus());
			this.showToast(`«${this.plain(row.name)}» удалён`, () => {
				this.arrDiagram.splice(Math.min(index, this.arrDiagram.length), 0, row);
				this.toast = null;
				nextTick(() => document.getElementById('handle-' + row._id)?.focus());
			});
		},
		showToast(text, undo) {
			clearTimeout(this.toastTimer);
			this.toast = { text, undo };
			this.toastTimer = setTimeout(() => (this.toast = null), undo ? TOAST_UNDO_MS : TOAST_MS);
			if (undo) this.say(text + '. Вернуть — Ctrl+Z или кнопка «Вернуть» в уведомлении');
		},
		pauseToast() {
			clearTimeout(this.toastTimer);
		},
		resumeToast() {
			if (this.toast) this.toastTimer = setTimeout(() => (this.toast = null), this.toast.undo ? TOAST_UNDO_MS : TOAST_MS);
		},

		moveRow(from, to) {
			if (from === to || to < 0 || to >= this.arrDiagram.length) return;
			const [row] = this.arrDiagram.splice(from, 1);
			this.arrDiagram.splice(to, 0, row);
		},
		move(index, dir) {
			const id = this.arrDiagram[index]._id;
			this.moveRow(index, index + dir);
			nextTick(() => document.getElementById('handle-' + id)?.focus());
		},
		dragStart(index, e) {
			this.drag.from = index;
			e.dataTransfer.effectAllowed = 'move';
			e.dataTransfer.setData('text/plain', String(index));
			const row = e.target.closest('tr');
			if (row) e.dataTransfer.setDragImage(row, 16, 16);
		},
		// строки реагируют только на перетаскивание строки, а не файла
		rowDragOver(index, e) {
			if (this.drag.from === null) return;
			e.preventDefault();
			this.drag.over = index;
		},
		rowDrop(index, e) {
			if (this.drag.from === null) return;
			e.preventDefault();
			this.moveRow(this.drag.from, index);
			this.dragEnd();
		},
		dragEnd() {
			this.drag.from = null;
			this.drag.over = null;
		},

		// Подтверждение окном страницы: true — «да», false — «Отмена», Escape или щелчок мимо окна
		ask(options) {
			if (this.dialogResolve) this.dialogResolve(false);
			this.dialog = { text: '', warning: '', list: [], listTitle: '', danger: false, ...options };
			return new Promise((resolve) => {
				this.dialogResolve = resolve;
				nextTick(() => this.$refs.dialog?.showModal?.());
			});
		},
		answerDialog(ok) {
			const resolve = this.dialogResolve;
			this.dialogResolve = null;
			if (this.$refs.dialog?.open) this.$refs.dialog.close();
			this.dialog = null;
			if (resolve) resolve(ok);
		},
		// щелчок по затемнению вокруг окна — это щелчок по самому <dialog>
		dialogClick(e) {
			if (e.target === e.currentTarget) this.answerDialog(false);
		},

		// Перед уходом со страницы: всё сохранить; не вышло — спросить окном страницы. true — можно уходить
		async readyToLeave(action) {
			const saved = await this.saveNow();
			const blocked = this.save.conflict && (this.dirtySettings || this.dirtyArchive);
			if (saved && !blocked) return true;
			const why = String(this.save.error || 'изменения не дошли до сервера').replace(/, повторю через \d+ с$/, '');
			return this.ask({
				title: 'Последние правки не сохранены',
				text: `Причина: ${why}. Если ${action}, они пропадут.`,
				ok: action === 'выйти' ? 'Выйти' : 'Перейти', danger: true,
			});
		},
		async leaveTo(href) {
			if (!(await this.readyToLeave('перейти'))) return;
			this.leaving = true;
			location.href = href;
		},
		async logout() {
			if (!(await this.readyToLeave('выйти'))) return;
			this.leaving = true;
			await api('POST', 'api/logout').catch(() => {});
			location.replace('login');
		},
	},
}).mount('#app');
