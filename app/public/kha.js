const { createApp, nextTick } = Vue;
const {
	EMPTY, MAX_SAMPLES, ELEMENT_LIMITS, FIELD_LABELS, keyOf, own, formatValue, cellText, fitsCell, exceeds, splitTables, problems, isDate, datesToCheck,
} = khaShared;

const XLSX_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const SAVE_DELAY_MS = 800;
const RETRY_S = [5, 15, 30];
const TOAST_MS = 7000;
// уведомление с «Вернуть» дольше: до кнопки ещё надо добраться, с клавиатуры — тем более
const TOAST_UNDO_MS = 20000;
const TIMEOUT_MS = 30000;
const LONG_TIMEOUT_MS = 120000;
const TABS = ['protocols', 'uploads', 'elements'];
const tabFromHash = () => TABS.find((t) => location.hash === '#' + t) || 'protocols';
const PLURAL = new Intl.PluralRules('ru');
const WORDS = {
	sample: { one: 'проба', few: 'пробы', many: 'проб', other: 'пробы' },
	element: { one: 'элемент', few: 'элемента', many: 'элементов', other: 'элемента' },
};
const NUMBER_TEXT = 'Номер протокола — целое число от 1 до 99999';
// «0,3» и «< 0,03» с русской раскладки — как остальные числа протокола, с точкой
const decimalPoint = (v) => (/^([<≤]\s*)?-?\d+,\d+$/.test(v) ? v.replace(',', '.') : v);
// Длины полей протокола — как у сервера: длиннее он молча обрежет
const FIELD_MAX = { method: 2000, lab: 2000, footnotes: 2000 };
const protocolNumber = (input) => (/^\s*\d{1,5}\s*$/.test(input) && Number(input) >= 1 ? Number(input) : null);
const TEXT_LABELS = {
	org: 'Организация (первая строка шапки)',
	address: 'Адрес и телефон (курсивом под названием)',
	lab: 'Блок лаборатории справа: первая строка жирным, остальные обычным',
	notice: 'Фраза о копировании протокола',
	title: 'Заголовок таблицы',
	pdkTitle: 'Заголовок столбца ПДК',
	footnotes: 'Сноски под таблицей, по абзацу в строке',
	executor: 'Исполнитель',
};
let nextId = 1;
const json = (v) => JSON.stringify(v);
// То, что страница правит и отправляет; значения проб из файла не отправляются — их меняет только сервер
const editable = (p) => ({
	number: p.number, date: p.date, fields: p.fields, datesToCheck: p.datesToCheck, texts: p.texts, elements: p.elements,
	samples: p.samples.map((s) => ({ id: s.id, label: s.label, manual: s.manual })),
});

class AuthError extends Error {}
class ConflictError extends Error {}
let onApiOk = () => {};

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
		if (!res.ok) throw Object.assign(new Error((data && data.message) || `ошибка сервера (${res.status})`), { status: res.status, data });
		onApiOk();
		return data;
	} finally {
		clearTimeout(timer);
	}
}
// ответы, которые повтор не исправит: неверный запрос, запрещено, слишком большой, протокол выдан
const FINAL_STATUSES = [400, 403, 413, 423];

createApp({
	// функция render приходит готовой из assets/render.js: шаблон компилирует сервер (lib/template.js)
	render: window.PLAZMA_RENDER,
	data: () => ({
		loaded: false,
		tab: tabFromHash(),
		catalog: [],
		catalogRev: 0,
		savedCatalog: '',
		// номер нового протокола: { year, number — null, если в году протоколов ещё не было, suggest }
		next: { year: 0, number: null, suggest: 1 },
		uploads: [],
		headers: [],
		keep: { keepDays: 0, keepMb: 0 },
		uploadId: null,
		uploadData: null,
		uploadError: '',
		picked: new Set(),
		sampleQuery: '',
		create: { busy: false, error: '', firstNumber: '', needNumber: false },
		protocols: [],
		// корзина: удалённые протоколы; list читается, когда её открывают
		trashCount: 0,
		trash: { open: false, list: [], loading: false, error: '' },
		protocolId: null,
		protocol: null,
		numberInput: '',
		protocolRev: 0,
		savedProtocol: '',
		protocolError: '',
		// протокол открывается: редактор недоступен, чтобы правка не ушла в старый
		opening: false,
		protocolQuery: '',
		// уходим со страницы сами (выход, переход к другому анализу): системное «Покинуть сайт?» не нужно
		leaving: false,
		// «Новый протокол» на вкладке протоколов: загрузка, отмеченные строки, поиск
		newForm: { open: false, uploadId: null, data: null, rows: new Set(), query: '', error: '' },
		// пробы для «Добавить пробы» в открытый протокол
		adding: { open: false, uploadId: null, data: null, rows: new Set(), busy: false, error: '', query: '' },
		refreshed: null,
		textsOpen: false,
		save: { state: 'idle', error: '', timer: null, pending: null, queued: false, retry: 0, conflict: '' },
		sessionExpired: false,
		upload: { busy: false, name: '', error: '' },
		dropOver: false,
		pdf: { busy: false, error: '' },
		newName: '',
		// перетаскивание строк справочника за ⋮⋮, как в морской воде
		drag: { from: null, over: null },
		toast: null,
		// окно подтверждения страницы вместо системного confirm(): { title, text, warning, list, listTitle, ok, danger }
		dialog: null,
		announce: '',
		fieldLabels: FIELD_LABELS,
		textLabels: TEXT_LABELS,
		empty: EMPTY,
		maxSamples: MAX_SAMPLES,
		elementLimits: ELEMENT_LIMITS,
		fieldMax: FIELD_MAX,
	}),

	computed: {
		saveText() {
			return { idle: '', saving: 'Сохраняю…', saved: 'Все изменения сохранены', error: 'Не сохранено: ' + this.save.error }[this.save.state];
		},
		catalogJson() {
			return json(this.catalog.map(({ _id, ...e }) => e));
		},
		dirtyCatalog() {
			return this.catalogJson !== this.savedCatalog;
		},
		protocolJson() {
			return this.protocol ? json(editable(this.protocol)) : '';
		},
		dirtyProtocol() {
			return !!this.protocol && this.protocolJson !== this.savedProtocol;
		},
		dirty() {
			return this.dirtyCatalog || this.dirtyProtocol || !!this.save.timer || !!this.save.pending || this.save.state === 'error';
		},
		conflictText() {
			if (this.save.conflict === 'issued') return 'Протокол стал выданным, пока вы его правили: последние правки не сохранены. «Открыть для правки» сохранит их.';
			const what = { elements: 'Справочник элементов', protocol: 'Этот протокол' }[this.save.conflict];
			return what ? `${what} изменили в другой вкладке — ваши последние правки не сохранены.` : '';
		},
		// правки протокола сейчас не отправляются: разошёлся с другой вкладкой или выдан
		protocolBlocked() {
			return this.save.conflict === 'protocol' || this.save.conflict === 'issued' || this.locked;
		},
		needFirstNumber() {
			return this.create.needNumber || !this.next.number;
		},
		selectedUpload() {
			return this.uploads.find((u) => u.id === this.uploadId) || null;
		},
		visibleSamples() {
			const query = this.sampleQuery.trim().toLowerCase();
			const list = this.uploadData ? this.uploadData.samples : [];
			return query ? list.filter((s) => s.mark.toLowerCase().includes(query)) : list;
		},
		allPicked() {
			return this.visibleSamples.length > 0 && this.visibleSamples.every((s) => this.picked.has(s.row));
		},
		locked() {
			return !!this.protocol && this.protocol.issued;
		},
		includedCount() {
			return this.protocol ? this.protocol.elements.filter((e) => e.included).length : 0;
		},
		// общая галка в шапке таблицы: все отмечены, или часть — тогда она «наполовину»
		allIncluded() {
			return !!this.protocol && this.protocol.elements.length > 0 && this.includedCount === this.protocol.elements.length;
		},
		someIncluded() {
			return this.includedCount > 0 && !this.allIncluded;
		},
		tables() {
			return this.protocol ? splitTables(this.protocol.samples.length) : [];
		},
		problemList() {
			if (!this.protocol) return [];
			const list = problems({ ...this.protocol, number: protocolNumber(this.numberInput) });
			if (this.numberInput.trim() && !protocolNumber(this.numberInput)) {
				const bad = list.find((p) => p.field === 'number');
				if (bad) bad.hint = `Нужно целое число от 1 до 99999. Пока сохранён прежний № ${this.protocol.number}`;
			}
			if (this.twin) {
				list.unshift({
					field: 'number', text: `номер ${this.twin.number} уже у протокола от ${this.twin.date || '—'}`,
					hint: `Этот номер уже у протокола от ${this.twin.date || '—'}: клиенты получат два протокола с одним номером`,
				});
			}
			if (this.cellStats.long) list.push({ field: 'long', text: `значений, которые в PDF будут мелкими или не поместятся: ${this.cellStats.long}` });
			return list;
		},
		// протокол того же года с тем же номером
		twin() {
			if (!this.protocol) return null;
			const n = protocolNumber(this.numberInput);
			return this.protocols.find((p) => p.id !== this.protocol.id && p.number === n && p.year === this.protocolYear) || null;
		},
		// ближайший свободный номер года протокола: за самым большим номером этого года
		freeNumber() {
			const used = this.protocols.filter((p) => p.year === this.protocolYear && p.id !== this.protocol?.id).map((p) => p.number);
			const fromList = used.length ? Math.max(...used) + 1 : 1;
			return this.next.year === this.protocolYear && this.next.number ? Math.max(fromList, this.next.number) : fromList;
		},
		// Плашка перед кнопкой PDF: по пункту на ошибку, с названием поля и тем, что не так
		alertList() {
			const names = { ...FIELD_LABELS, number: 'Номер протокола', date: 'Дата протокола', dates: 'Даты 5 и 7', samples: 'Пробы', elements: 'Элементы', long: 'Значения' };
			return this.problemList.map((p) => ({ ...p, line: p.hint ? `${names[p.field] || ''}: ${p.hint}` : p.text.charAt(0).toUpperCase() + p.text.slice(1) }));
		},
		// PDF без проб или без элементов сервер не соберёт
		unprintable() {
			return this.problemList.find((p) => p.field === 'samples' || p.field === 'elements') || null;
		},
		// сколько проб в таблице PDF, где стоит проба с этим номером по порядку
		tableSizes() {
			const sizes = [];
			for (const n of this.tables) for (let i = 0; i < n; i++) sizes.push(n);
			return sizes;
		},
		protocolYear() {
			return Number(/(\d{4})\s*$/.exec(String(this.protocol?.date ?? ''))?.[1]) || this.protocol?.year;
		},
		cellStats() {
			const stats = { empty: 0, over: 0, manual: 0, long: 0 };
			if (!this.protocol) return stats;
			for (const e of this.protocol.elements.filter((x) => x.included)) {
				this.protocol.samples.forEach((s, i) => {
					const t = cellText(s, e);
					if (t === EMPTY) stats.empty++;
					if (exceeds(t, e.pdk)) stats.over++;
					if (own(s.manual, keyOf(e))) stats.manual++;
					if (!fitsCell(t, this.tableSizes[i])) stats.long++;
				});
			}
			return stats;
		},
		newSamples() {
			const list = this.newForm.data ? this.newForm.data.samples : [];
			const query = this.newForm.query.trim().toLowerCase();
			return query ? list.filter((s) => s.mark.toLowerCase().includes(query)) : list;
		},
		addingSamples() {
			const list = this.adding.data ? this.adding.data.samples : [];
			const query = this.adding.query.trim().toLowerCase();
			return query ? list.filter((s) => s.mark.toLowerCase().includes(query)) : list;
		},
		visibleProtocols() {
			const query = this.protocolQuery.trim().toLowerCase();
			if (!query) return this.protocols;
			return this.protocols.filter((p) => [p.number, p.date, p.customer, ...(p.marks || [])].some((v) => String(v ?? '').toLowerCase().includes(query)));
		},
		// отмеченные пробы, которые поиск сейчас прячет: они всё равно уйдут в протокол
		hiddenPicked() {
			const shown = new Set(this.visibleSamples.map((s) => s.row));
			return [...this.picked].filter((row) => !shown.has(row)).length;
		},
		// Ошибки справочника, из-за которых протокол напечатает «не опр.» или двойные строки
		catalogProblems() {
			const list = [], keys = new Map();
			for (const e of this.catalog) {
				const name = e.name || 'без названия';
				if (!String(e.symbol ?? '').trim()) list.push({ id: e._id, field: 'symbol', text: `${name}: нет символа` });
				const key = keyOf(e);
				if (key && keys.has(key)) list.push({ id: e._id, field: 'symbol', text: `${name}: столбец «${key}» уже у элемента «${keys.get(key)}»` });
				else if (key) keys.set(key, name);
				if (key && this.headers.length && !this.headers.includes(key)) list.push({ id: e._id, field: 'header', text: `${name}: столбца «${key}» нет в последнем файле` });
			}
			return list;
		},
	},

	async mounted() {
		try {
			const [settings, uploads, protocols] = await Promise.all([api('GET', 'api/settings'), api('GET', 'api/uploads'), api('GET', 'api/protocols')]);
			this.applySettings(settings);
			this.applyUploads(uploads);
			this.applyProtocols(protocols);
			const wanted = Number(new URLSearchParams(location.search).get('protocol'));
			const open = this.protocols.find((p) => p.id === wanted) || this.protocols[0];
			if (!this.protocols.length && !location.hash) this.tab = 'uploads';
			this.uploadId = this.uploads[0]?.id ?? null;
			await Promise.all([open ? this.openProtocol(open.id) : null, this.loadUpload()]);
			this.loaded = true;
			await nextTick();
			this.$watch(() => this.catalogJson, () => this.dirtyCatalog && this.scheduleSave());
			this.$watch(() => this.protocolJson, () => this.dirtyProtocol && this.scheduleSave());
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
			// Ctrl+Z, пока видно уведомление с «Вернуть»: до кнопки внизу с клавиатуры далеко. В полях — их собственная отмена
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
			if (this.tab !== 'uploads') this.setTab('uploads');
			this.onDrop(e);
		});
	},

	methods: {
		applySettings(s) {
			this.catalog = s.elements.map((e) => ({ ...e, _id: nextId++ }));
			this.catalogRev = s.elementsRev;
			this.savedCatalog = this.catalogJson;
		},
		applyUploads(data) {
			this.uploads = data.uploads;
			this.headers = data.headers;
			this.keep = { keepDays: data.keepDays, keepMb: data.keepMb };
		},
		applyProtocols(data) {
			this.protocols = data.protocols;
			this.trashCount = data.trashCount ?? 0;
			if (this.trash.open) this.loadTrash();
			// поле первого номера: предложение сервера, пока специалист его не правил; с новым годом — заново
			if (!this.create.firstNumber || this.next.year !== data.next.year) this.create.firstNumber = String(data.next.suggest);
			this.next = data.next;
		},
		// Протокол с сервера целиком; несохранённые правки открытого — только если их нет
		applyProtocol(p) {
			this.protocol = p;
			this.protocolId = p.id;
			this.protocolRev = p.rev;
			this.numberInput = String(p.number);
			this.savedProtocol = json(editable(p));
			const item = this.protocols.find((x) => x.id === p.id);
			if (item) Object.assign(item, this.listItem(p));
		},
		listItem(p) {
			return {
				number: p.number, year: p.year, date: p.date, customer: p.fields.customer, sampleCount: p.samples.length,
				elementCount: p.elements.filter((e) => e.included).length, marks: p.samples.map((s) => s.mark), issued: p.issued, issuesAt: p.issuesAt,
				updatedAt: p.updatedAt,
			};
		},
		async openProtocol(id) {
			if (!(await this.saveNow())) return this.showToast('Сначала нужно сохранить правки: ' + this.save.error);
			this.protocolError = '';
			this.refreshed = null;
			this.adding.open = false;
			// «Вернуть» из уведомления относится к протоколу, который был открыт: в другом оно навредило бы
			if (this.toast && this.toast.protocolId) this.toast = null;
			this.opening = true;
			try {
				const { protocol } = await api('GET', `api/protocols/${id}`);
				if (this.save.conflict === 'protocol' || this.save.conflict === 'issued') Object.assign(this.save, { conflict: '', error: '', state: 'idle' });
				this.applyProtocol(protocol);
				this.updateUrl();
			} catch (e) {
				if (e instanceof AuthError) this.sessionExpired = true;
				if (e.status === 404) {
					this.applyProtocols(await api('GET', 'api/protocols'));
					this.protocol = null;
					this.protocolId = null;
				}
				this.protocolError = 'Протокол не открыт: ' + e.message;
			} finally {
				this.opening = false;
			}
		},
		async selectProtocol(id) {
			await this.openProtocol(id);
			if (matchMedia('(max-width: 760px)').matches) nextTick(() => document.getElementById('protocol-title')?.scrollIntoView({ block: 'start' }));
			nextTick(() => document.getElementById('protocol-title')?.focus());
		},
		async loadUpload() {
			this.uploadError = '';
			if (!this.uploadId) {
				this.uploadData = null;
				return;
			}
			try {
				const data = await api('GET', `api/uploads/${this.uploadId}/samples`);
				if (data.upload.id === this.uploadId) this.uploadData = data;
			} catch (e) {
				if (e instanceof AuthError) this.sessionExpired = true;
				this.uploadError = 'Пробы не прочитаны: ' + e.message;
			}
		},
		async selectUpload(id) {
			this.uploadId = id;
			this.uploadData = null;
			this.picked = new Set();
			await this.loadUpload();
		},
		async refresh() {
			if (!this.loaded || this.dirty) return;
			try {
				const [settings, uploads, protocols] = await Promise.all([api('GET', 'api/settings'), api('GET', 'api/uploads'), api('GET', 'api/protocols')]);
				if (this.dirty) return;
				if (settings.elementsRev !== this.catalogRev) this.applySettings(settings);
				this.applyUploads(uploads);
				this.applyProtocols(protocols);
				if (this.protocolId) {
					try {
						const { protocol } = await api('GET', `api/protocols/${this.protocolId}`);
						if (!this.dirty) this.applyProtocol(protocol);
					} catch (e) {
						if (e.status !== 404) throw e;
						this.protocol = null;
						this.protocolId = null;
						this.updateUrl();
						this.showToast('Открытый протокол удалили в другой вкладке');
					}
				}
				if (!this.selectedUpload) this.uploadId = this.uploads[0]?.id ?? null;
				await this.loadUpload();
			} catch (e) {
				if (e instanceof AuthError) this.sessionExpired = true;
			}
		},
		// «Обновить данные» после конфликта: разошедшаяся часть — с сервера, без перезагрузки страницы
		async reloadData() {
			try {
				const [settings, protocols] = await Promise.all([api('GET', 'api/settings'), api('GET', 'api/protocols')]);
				this.applySettings(settings);
				this.applyProtocols(protocols);
				if (this.protocolId) this.applyProtocol((await api('GET', `api/protocols/${this.protocolId}`)).protocol);
				Object.assign(this.save, { conflict: '', error: '', state: 'idle' });
				this.say('Данные обновлены');
			} catch (e) {
				if (e instanceof AuthError) this.sessionExpired = true;
				this.showToast('Не обновлено: ' + e.message);
			}
		},
		updateUrl() {
			const query = this.protocolId ? '?protocol=' + this.protocolId : '';
			history.replaceState(null, '', location.pathname + query + (this.tab === 'protocols' ? '' : '#' + this.tab));
		},
		setTab(tab) {
			this.tab = tab;
			this.updateUrl();
		},
		switchTab(dir) {
			const next = TABS[(TABS.indexOf(this.tab) + dir + TABS.length) % TABS.length];
			this.setTab(next);
			nextTick(() => this.$refs['tab-' + next]?.focus());
		},
		goTab(index) {
			const next = TABS.at(index);
			this.setTab(next);
			nextTick(() => this.$refs['tab-' + next]?.focus());
		},

		// --- пробы загрузки и новый протокол
		togglePick(row) {
			if (this.picked.has(row)) this.picked.delete(row);
			else this.picked.add(row);
		},
		togglePickAll() {
			const pick = !this.allPicked;
			for (const s of this.visibleSamples) {
				if (pick) this.picked.add(s.row);
				else this.picked.delete(s.row);
			}
		},
		// Новый протокол из проб uploadId/rows: номер первого протокола года — из поля, ошибка — в create.error.
		// Общий для вкладки загрузок и для «Новый протокол» на вкладке протоколов; true — создан
		async createFrom(uploadId, rows) {
			if (this.create.busy || !rows.length) return false;
			const first = protocolNumber(this.create.firstNumber);
			if (this.needFirstNumber && !first) {
				this.create.error = NUMBER_TEXT;
				nextTick(() => document.getElementById(this.newForm.open ? 'new-first-number' : 'first-number')?.focus());
				return false;
			}
			if (rows.length > MAX_SAMPLES) {
				this.create.error = `В протоколе не больше ${MAX_SAMPLES} проб`;
				return false;
			}
			this.create.busy = true;
			this.create.error = '';
			try {
				if (!(await this.saveNow())) throw new Error('сначала нужно сохранить изменения: ' + this.save.error);
				const { protocol } = await api('POST', 'api/protocols', { uploadId, rows, ...(this.needFirstNumber ? { number: first } : {}) });
				this.create.needNumber = false;
				this.applyProtocols(await api('GET', 'api/protocols'));
				this.applyProtocol(protocol);
				this.updateUrl();
				this.say(`Создан протокол № ${protocol.number}, проб: ${protocol.samples.length}`);
				return true;
			} catch (e) {
				if (e instanceof AuthError) this.sessionExpired = true;
				if (e.data && e.data.needNumber) this.create.needNumber = true;
				this.create.error = 'Протокол не создан: ' + e.message;
				return false;
			} finally {
				this.create.busy = false;
			}
		},
		async createProtocol() {
			const rows = (this.uploadData ? this.uploadData.samples : []).filter((s) => this.picked.has(s.row)).map((s) => s.row);
			if (!(await this.createFrom(this.uploadId, rows))) return;
			this.picked = new Set();
			await this.loadUpload();
			this.setTab('protocols');
			nextTick(() => document.getElementById('protocol-title')?.focus());
		},
		// «Новый протокол» на вкладке протоколов: выбрать загрузку и пробы, не уходя к загрузкам
		async startNew() {
			this.create.error = '';
			this.newForm = { open: true, uploadId: this.uploads[0]?.id ?? null, data: null, rows: new Set(), query: '', error: '' };
			await this.loadNew();
			nextTick(() => document.getElementById(this.uploads.length ? 'new-upload' : 'new-to-uploads')?.focus());
		},
		async loadNew() {
			this.newForm.data = null;
			this.newForm.rows = new Set();
			this.newForm.error = '';
			if (!this.newForm.uploadId) return;
			try {
				this.newForm.data = await api('GET', `api/uploads/${this.newForm.uploadId}/samples`);
			} catch (e) {
				if (e instanceof AuthError) this.sessionExpired = true;
				this.newForm.error = 'Пробы не прочитаны: ' + e.message;
			}
		},
		toggleNew(row) {
			if (this.newForm.rows.has(row)) this.newForm.rows.delete(row);
			else this.newForm.rows.add(row);
		},
		async createFromNew() {
			const order = (this.newForm.data ? this.newForm.data.samples : []).map((s) => s.row);
			const rows = order.filter((row) => this.newForm.rows.has(row));
			if (!(await this.createFrom(this.newForm.uploadId, rows))) return;
			this.newForm.open = false;
			if (this.newForm.uploadId === this.uploadId) await this.loadUpload();
			nextTick(() => document.getElementById('protocol-title')?.focus());
		},
		closeNew() {
			this.newForm.open = false;
			this.create.error = '';
			nextTick(() => document.getElementById('new-protocol')?.focus());
		},

		onPick(e) {
			const file = e.target.files[0];
			e.target.value = '';
			if (file && !this.upload.busy) this.sendExcel(file);
		},
		onDrop(e) {
			this.dropOver = false;
			const files = e.dataTransfer.files;
			if (files.length > 1) this.showToast(`Перетащили файлов: ${files.length}. Загружаю только первый — ${files[0].name}`);
			if (files[0] && !this.upload.busy) this.sendExcel(files[0]);
		},
		async sendExcel(file) {
			this.upload.error = '';
			if (!/\.xlsx$/i.test(file.name)) {
				this.upload.error = `«${file.name}» не подходит: нужен файл Excel с расширением .xlsx`;
				return;
			}
			if (file.size > 5 * 1024 * 1024) {
				this.upload.error = `«${file.name}» больше 5 МБ. Удалите из книги картинки и лишние листы и загрузите снова`;
				return;
			}
			this.upload.busy = true;
			this.upload.name = file.name;
			try {
				const data = await api('POST', 'api/uploads', new Blob([file], { type: XLSX_TYPE }), {
					'Content-Type': XLSX_TYPE,
					'X-File-Name': encodeURIComponent(file.name),
				}, LONG_TIMEOUT_MS);
				this.applyUploads(await api('GET', 'api/uploads'));
				await this.selectUpload(data.upload.id);
				nextTick(() => document.getElementById('upload-title')?.focus());
				const d = this.uploadData;
				const warn = d && (d.unknownHeaders.length || d.missingElements.length || d.duplicates.length) ? '. Есть предупреждения о столбцах — они над списком проб' : '';
				this.say(`Файл ${file.name} загружен, проб: ${data.upload.sampleCount}${warn}`);
				if (data.removed) this.showToast(`Автоочистка удалила старых загрузок: ${data.removed}`);
			} catch (e) {
				if (e instanceof AuthError) this.sessionExpired = true;
				this.upload.error = 'Файл не загружен: ' + e.message;
			} finally {
				this.upload.busy = false;
			}
		},
		async deleteUpload() {
			const upload = this.selectedUpload;
			if (!upload || !(await this.ask({
				title: `Удалить загрузку «${upload.name}»?`, text: 'Протоколы из её проб останутся: у них свои копии значений.', ok: 'Удалить', danger: true,
			}))) return;
			try {
				await api('DELETE', `api/uploads/${upload.id}`);
				this.applyUploads(await api('GET', 'api/uploads'));
				this.say(`Загрузка ${upload.name} удалена`);
				await this.selectUpload(this.uploads[0]?.id ?? null);
			} catch (e) {
				if (e instanceof AuthError) this.sessionExpired = true;
				this.showToast('Не удалено: ' + e.message);
			}
		},

		// --- редактор протокола
		setNumber(value) {
			this.numberInput = value;
			const n = protocolNumber(value);
			if (n) this.protocol.number = n;
		},
		setDate(key, iso) {
			const value = this.fromIsoDate(iso);
			if (key === 'date') this.protocol.date = value;
			else {
				this.protocol.fields[key] = value;
				// проверена только эта дата; вторая остаётся подсвеченной
				this.protocol.datesToCheck = datesToCheck(this.protocol).filter((k) => k !== key);
			}
		},
		toCheck(key) {
			return !!this.protocol && datesToCheck(this.protocol).includes(key);
		},
		datesVerified() {
			this.protocol.datesToCheck = [];
			this.say('Даты отмечены как проверенные');
		},
		useFreeNumber() {
			this.setNumber(String(this.freeNumber));
			this.say(`Номер протокола: ${this.freeNumber}`);
		},
		setToday() {
			const d = new Date();
			const pad = (n) => String(n).padStart(2, '0');
			this.protocol.date = `${pad(d.getDate())}.${pad(d.getMonth() + 1)}.${d.getFullYear()}`;
		},
		hasProblem(field) {
			return this.problemList.some((p) => p.field === field);
		},
		// Текст под полем: что именно с ним не так
		fieldHint(field) {
			return this.problemList.filter((p) => p.field === field && p.hint).map((p) => p.hint).join('. ');
		},
		focusProblem(p) {
			const id = { samples: 'add-samples', elements: 'elements-all', long: 'elements-all', dates: 'f-received' }[p.field] || 'f-' + p.field;
			document.getElementById(id)?.focus();
		},
		cellValue(s, e) {
			return own(s.manual, keyOf(e)) ?? formatValue(own(s.values, keyOf(e))) ?? '';
		},
		fileValue(s, e) {
			return formatValue(own(s.values, keyOf(e))) ?? EMPTY;
		},
		isManual(s, e) {
			return own(s.manual, keyOf(e)) != null;
		},
		// Пусто или как в файле — правки нет, печатается значение из файла
		setManual(s, e, value) {
			const key = keyOf(e), v = decimalPoint(String(value).trim());
			if (!v || v === (formatValue(own(s.values, key)) ?? '')) delete s.manual[key];
			else s.manual[key] = v;
		},
		// после правки поле показывает то, что уйдёт в PDF: очищенное без правки — снова значение файла
		onCell(s, e, event) {
			this.setManual(s, e, event.target.value);
			event.target.value = this.cellValue(s, e);
		},
		fromFile(s, e) {
			delete s.manual[keyOf(e)];
			this.say(`${e.name}: значение из файла, ${this.fileValue(s, e)}`);
		},
		cellClass(s, e, index) {
			const t = cellText(s, e);
			return {
				'is-manual': this.isManual(s, e), 'is-empty': t === EMPTY, 'is-over': exceeds(t, e.pdk),
				'is-long': !fitsCell(t, this.tableSizes[index]),
			};
		},
		cellTitle(s, e, index) {
			const t = cellText(s, e), notes = [];
			if (this.isManual(s, e)) notes.push(`Изменено вручную, в файле: ${this.fileValue(s, e)}`);
			if (t === EMPTY) notes.push(`В файле пусто — в PDF будет «${EMPTY}»`);
			if (exceeds(t, e.pdk)) notes.push(`Выше ПДК ${e.pdk}`);
			if (!fitsCell(t, this.tableSizes[index])) notes.push('Длинное значение: в PDF не поместится целиком');
			return notes.join('. ');
		},
		// ПДК в протоколе своя копия: правка меняет только этот протокол, справочник — на вкладке «Элементы»
		catalogPdk(e) {
			const row = this.catalog.find((x) => x.symbol === e.symbol);
			return row ? row.pdk : null;
		},
		pdkChanged(e) {
			const pdk = this.catalogPdk(e);
			return pdk !== null && String(pdk).trim() !== String(e.pdk ?? '').trim();
		},
		normalizePdk(e) {
			e.pdk = decimalPoint(String(e.pdk ?? '').trim());
		},
		pdkFromCatalog(e) {
			e.pdk = this.catalogPdk(e) ?? '';
			this.say(`${e.name}: ПДК из справочника, ${e.pdk || 'не нормируется'}`);
		},
		pdkTitle(e) {
			return this.pdkChanged(e)
				? `В этом протоколе своё ПДК; в справочнике: ${this.catalogPdk(e) || '-'}`
				: 'ПДК только для этого протокола; общее — на вкладке «Элементы»';
		},
		hasData(e) {
			return this.protocol.samples.some((s) => cellText(s, e) !== EMPTY);
		},
		setIncluded(mode) {
			for (const e of this.protocol.elements) e.included = mode === 'all' ? true : mode === 'none' ? false : this.hasData(e);
			this.say({ all: 'Выбраны все элементы', none: 'Галки сняты со всех элементов', data: 'Выбраны элементы с данными' }[mode] + `: ${this.includedCount} из ${this.protocol.elements.length}`);
		},
		// Строки элементов из справочника: галки остаются по символу, новые отмечены, если у проб есть их столбец
		async takeCatalog() {
			const changed = this.protocol.elements.filter((e) => this.pdkChanged(e));
			if (!(await this.ask({
				title: 'Взять элементы из справочника?', text: 'Строки элементов этого протокола заменятся строками справочника. Галки сохранятся.', ok: 'Заменить',
				listTitle: `ПДК, изменённые в этом протоколе, вернутся к справочнику (${changed.length}):`,
				list: changed.map((e) => `${e.name}: ${e.pdk || '-'} → ${this.catalogPdk(e) || '-'}`),
			}))) return;
			const before = this.protocol.elements;
			const protocol = this.protocol;
			protocol.elements = this.catalog.map(({ _id, ...e }) => {
				const old = before.find((x) => x.symbol === e.symbol);
				const present = protocol.samples.some((s) => own(s.values, keyOf(e)) !== undefined);
				return { ...e, included: old ? old.included : present };
			});
			this.showToast('Элементы взяты из справочника', () => {
				protocol.elements = before;
				this.toast = null;
			}, protocol.id);
		},
		moveSample(index, dir) {
			const list = this.protocol.samples, to = index + dir;
			if (to < 0 || to >= list.length) return;
			const [s] = list.splice(index, 1);
			list.splice(to, 0, s);
			nextTick(() => document.getElementById(`move-${dir < 0 ? 'up' : 'down'}-${s.id}`)?.focus());
		},
		// Убранные подряд пробы возвращаются все одной кнопкой «Вернуть», на свои места
		removeSample(index) {
			const protocol = this.protocol;
			const [s] = protocol.samples.splice(index, 1);
			const removed = this.toast?.kind === 'samples' && this.toast.protocolId === protocol.id ? this.toast.removed : [];
			removed.push({ s, index });
			nextTick(() => document.getElementById('add-samples')?.focus());
			const text = removed.length > 1 ? `Убрано проб из протокола: ${removed.length}` : `Проба ${s.label} убрана из протокола`;
			this.showToast(text, () => {
				for (const r of [...removed].reverse()) protocol.samples.splice(Math.min(r.index, protocol.samples.length), 0, r.s);
				this.toast = null;
			}, protocol.id);
			Object.assign(this.toast, { kind: 'samples', removed });
		},
		async startAdding() {
			this.adding = { open: true, uploadId: this.uploads[0]?.id ?? null, data: null, rows: new Set(), busy: false, error: '', query: '' };
			await this.loadAdding();
			nextTick(() => document.getElementById('adding-upload')?.focus());
		},
		async loadAdding() {
			this.adding.data = null;
			this.adding.rows = new Set();
			if (!this.adding.uploadId) return;
			try {
				this.adding.data = await api('GET', `api/uploads/${this.adding.uploadId}/samples`);
			} catch (e) {
				if (e instanceof AuthError) this.sessionExpired = true;
				this.adding.error = 'Пробы не прочитаны: ' + e.message;
			}
		},
		toggleAdding(row) {
			if (this.adding.rows.has(row)) this.adding.rows.delete(row);
			else this.adding.rows.add(row);
		},
		inProtocol(s) {
			return this.protocol.samples.some((x) => x.uploadId === this.adding.uploadId && x.row === s.row);
		},
		// та же маркировка уже есть в протоколе (из другой загрузки) — номер пробы по порядку
		sameMarkAt(s) {
			const i = this.protocol.samples.findIndex((x) => x.mark === s.mark);
			return i < 0 ? 0 : i + 1;
		},
		// Пробы uploadId/rows в конец открытого протокола; число добавленных или ошибка исключением
		async addSamplesTo(uploadId, rows) {
			if (!(await this.saveNow())) throw new Error('сначала нужно сохранить изменения: ' + this.save.error);
			const { protocol, added } = await api('POST', `api/protocols/${this.protocol.id}/samples`, { uploadId, rows, rev: this.protocolRev });
			this.applyProtocol(protocol);
			return added;
		},
		async addPicked() {
			if (this.adding.busy || !this.adding.rows.size) return;
			this.adding.busy = true;
			this.adding.error = '';
			try {
				const added = await this.addSamplesTo(this.adding.uploadId, [...this.adding.rows]);
				this.adding.open = false;
				this.say(`Добавлено проб: ${added}`);
				nextTick(() => document.getElementById('add-samples')?.focus());
			} catch (e) {
				this.apiFailed(e);
				this.adding.error = 'Пробы не добавлены: ' + e.message;
			} finally {
				this.adding.busy = false;
			}
		},
		// «Добавить в протокол № …» на вкладке загрузок: отмеченные пробы — в открытый черновик
		async addToOpen() {
			if (this.create.busy || !this.picked.size || !this.protocol || this.locked) return;
			this.create.busy = true;
			this.create.error = '';
			try {
				const rows = (this.uploadData ? this.uploadData.samples : []).filter((s) => this.picked.has(s.row)).map((s) => s.row);
				const added = await this.addSamplesTo(this.uploadId, rows);
				this.picked = new Set();
				await this.loadUpload();
				this.setTab('protocols');
				nextTick(() => document.getElementById('protocol-title')?.focus());
				this.say(`В протокол № ${this.protocol.number} добавлено проб: ${added}`);
			} catch (e) {
				this.apiFailed(e);
				this.create.error = 'Пробы не добавлены: ' + e.message;
			} finally {
				this.create.busy = false;
			}
		},
		// Сначала показать, что придёт из файлов и откуда, применить — по кнопке
		async refreshValues() {
			if (!(await this.saveNow())) return this.showToast('Сначала нужно сохранить правки: ' + this.save.error);
			try {
				const preview = await api('POST', `api/protocols/${this.protocol.id}/refresh`, { rev: this.protocolRev });
				const nothing = !preview.changes.length && !preview.sources.length;
				this.refreshed = { ...preview, preview: !nothing, protocolId: this.protocol.id };
				const edits = preview.manual.length ? `. Ручных правок в протоколе: ${preview.manual.length}, они остаются` : '';
				this.say((nothing ? 'Значения в файлах те же' : `Из файлов придут изменения: ${preview.changes.length}. Проверьте и нажмите «Применить»`) + edits);
				nextTick(() => document.getElementById('refresh-apply')?.focus());
			} catch (e) {
				this.apiFailed(e);
				this.showToast('Значения не прочитаны: ' + e.message);
			}
		},
		async applyRefresh() {
			if (!this.refreshed || this.refreshed.protocolId !== this.protocolId) return;
			if (!(await this.saveNow())) return this.showToast('Сначала нужно сохранить правки: ' + this.save.error);
			try {
				const chosen = (this.refreshed.manual || []).filter((m) => m.take);
				const { protocol, changes, missing, ambiguous, sources, manual } = await api('POST', `api/protocols/${this.protocol.id}/refresh`, { rev: this.protocolRev, apply: true });
				this.applyProtocol(protocol);
				// выбранные «из файла» — снимаем правки уже в обновлённом протоколе, автосохранение их отправит
				for (const m of chosen) {
					const s = this.protocol.samples.find((x) => x.id === m.sampleId);
					if (s) delete s.manual[m.key];
				}
				const left = manual.filter((m) => !chosen.some((c) => c.sampleId === m.sampleId && c.key === m.key));
				this.refreshed = { preview: false, changes, missing, ambiguous, sources, manual: left, protocolId: protocol.id };
				this.say(`Значения обновлены, изменений: ${changes.length}`);
			} catch (e) {
				this.apiFailed(e);
				this.showToast('Значения не обновлены: ' + e.message);
			}
		},
		shown(v) {
			return formatValue(v) ?? 'пусто';
		},
		// «Взять из файла» в списке ручных правок. До «Применить» это только выбор: правка снимется вместе
		// с применением, «Отмена» её сохранит. После «Применить» — сразу
		takeFile(item) {
			if (this.refreshed.preview) {
				item.take = !item.take;
				this.say(`${item.label}, ${item.element}: ${item.take ? 'возьмётся из файла при «Применить»' : 'ручная правка останется'}`);
				return;
			}
			const s = this.protocol.samples.find((x) => x.id === item.sampleId);
			if (s) delete s.manual[item.key];
			this.refreshed.manual = this.refreshed.manual.filter((x) => x !== item);
			this.say(`${item.label}, ${item.element}: значение из файла`);
		},
		takeAllFiles() {
			const count = this.refreshed.manual.length;
			if (this.refreshed.preview) {
				for (const item of this.refreshed.manual) item.take = true;
				this.say(`Из файла при «Применить»: ${count}`);
				return;
			}
			for (const item of this.refreshed.manual) {
				const s = this.protocol.samples.find((x) => x.id === item.sampleId);
				if (s) delete s.manual[item.key];
			}
			this.refreshed.manual = [];
			this.say(`Значения из файла вместо ручных правок: ${count}`);
		},
		// ручная правка той же ячейки, что строка списка изменений: в PDF останется она
		manualOf(change) {
			return (this.refreshed?.manual || []).find((m) => m.sampleId === change.sampleId && m.key === change.key && !m.take) || null;
		},
		// «Закрыть для правок»: протокол выдан сразу, не дожидаясь суток после первого PDF
		async issueNow() {
			if (this.unprintable) return this.showToast('Не закрыт: ' + this.unprintable.text);
			const closed = await this.ask({
				title: `Закрыть протокол № ${this.protocol.number} для правок?`,
				text: 'Править и удалить его будет нельзя. Открыть снова можно кнопкой «Открыть для правки».',
				list: this.alertList.map((p) => p.line), listTitle: `В протоколе есть ошибки (${this.alertList.length}):`,
				ok: 'Закрыть для правок',
			});
			if (!closed) return;
			if (!(await this.saveNow())) return this.showToast('Сначала нужно сохранить правки: ' + this.save.error);
			try {
				const { protocol } = await api('POST', `api/protocols/${this.protocol.id}/issue`);
				this.applyProtocol(protocol);
				this.say(`Протокол № ${protocol.number} закрыт для правок`);
				nextTick(() => document.getElementById('reopen')?.focus());
			} catch (e) {
				this.apiFailed(e);
				this.showToast('Не закрыт: ' + e.message);
			}
		},
		// Правки, не сохранённые из-за выдачи, остаются на странице и уходят сразу после открытия
		async reopen() {
			try {
				const { protocol } = await api('POST', `api/protocols/${this.protocol.id}/reopen`);
				const unsaved = this.dirtyProtocol && protocol.id === this.protocolId;
				if (unsaved) {
					Object.assign(this.protocol, { issued: false, issuesAt: protocol.issuesAt, firstPdfAt: protocol.firstPdfAt, updatedAt: protocol.updatedAt });
					this.protocolRev = protocol.rev;
				} else this.applyProtocol(protocol);
				if (this.save.conflict === 'issued') Object.assign(this.save, { conflict: '', error: '', state: 'idle' });
				if (unsaved) this.scheduleSave();
				this.say('Протокол открыт для правки');
			} catch (e) {
				this.apiFailed(e);
				this.showToast('Не открыт: ' + e.message);
			}
		},
		async deleteProtocol() {
			const p = this.protocol;
			if (!(await this.saveNow())) return this.showToast('Сначала нужно сохранить правки: ' + this.save.error);
			try {
				await api('DELETE', `api/protocols/${p.id}`);
				this.applyProtocols(await api('GET', 'api/protocols'));
				// следующий не открываем: Enter по той же кнопке удалил бы и его
				this.protocol = null;
				this.protocolId = null;
				this.updateUrl();
				nextTick(() => document.getElementById('protocols-title-visible')?.focus());
				this.showToast(`Протокол № ${p.number} перемещён в корзину`, () => {
					this.toast = null;
					this.restoreProtocol(p.id);
				});
			} catch (e) {
				this.apiFailed(e);
				this.showToast('Не удалён: ' + e.message);
			}
		},
		async toggleTrash() {
			this.trash.open = !this.trash.open;
			if (this.trash.open) await this.loadTrash();
		},
		async loadTrash() {
			this.trash.loading = true;
			this.trash.error = '';
			try {
				this.trash.list = (await api('GET', 'api/protocols/trash')).protocols;
				this.trashCount = this.trash.list.length;
			} catch (e) {
				if (e instanceof AuthError) this.sessionExpired = true;
				this.trash.error = 'Корзина не прочитана: ' + e.message;
			} finally {
				this.trash.loading = false;
			}
		},
		async purge(p) {
			const sure = await this.ask({
				title: `Удалить протокол № ${p.number} навсегда?`, text: 'Вернуть его будет нельзя. Номер второй раз не выдастся.', ok: 'Удалить навсегда', danger: true,
			});
			if (!sure) return;
			try {
				await api('DELETE', `api/protocols/${p.id}/forever`);
				await this.loadTrash();
				this.say(`Протокол № ${p.number} удалён навсегда`);
				nextTick(() => document.getElementById('trash-toggle')?.focus());
			} catch (e) {
				this.apiFailed(e);
				this.showToast('Не удалён: ' + e.message);
			}
		},
		async restoreProtocol(id) {
			try {
				await api('POST', `api/protocols/${id}/restore`);
				this.applyProtocols(await api('GET', 'api/protocols'));
				await this.openProtocol(id);
				nextTick(() => document.getElementById('protocol-title')?.focus());
				this.say(`Протокол № ${this.protocol?.number ?? ''} возвращён`);
			} catch (e) {
				this.apiFailed(e);
				this.showToast('Не возвращён: ' + e.message);
			}
		},
		apiFailed(e) {
			if (e instanceof AuthError) this.sessionExpired = true;
			if (e.status === 423 && this.protocolId) this.openProtocol(this.protocolId);
		},

		// окно открываем сразу в обработчике клика, иначе браузер заблокирует его как всплывающее
		async openPdf() {
			if (this.pdf.busy || !this.protocol) return;
			this.pdf.error = '';
			if (this.unprintable) {
				this.pdf.error = 'PDF не собран: ' + this.unprintable.text;
				return;
			}
			const win = window.open('', '_blank');
			if (win) win.document.title = win.document.body.textContent = 'Готовлю протокол…';
			this.pdf.busy = true;
			try {
				if (!(await this.saveNow())) {
					if (win) win.close();
					this.pdf.error = 'PDF не открыт: изменения не сохранились (' + this.save.error + ')';
					return;
				}
				// первый PDF запускает сутки до выдачи; отметка — отдельным запросом со страницы
				const id = this.protocol.id;
				const { protocol } = await api('POST', `api/protocols/${id}/printed`);
				if (protocol.id === this.protocolId) Object.assign(this.protocol, { firstPdfAt: protocol.firstPdfAt, issuesAt: protocol.issuesAt, issued: protocol.issued });
				const url = `api/protocols/${id}/pdf?v=${Date.now()}`;
				if (win) win.location.replace(new URL(url, location.href).href);
				else this.pdf.error = 'Браузер заблокировал новое окно. Разрешите всплывающие окна для этого сайта';
			} catch (e) {
				if (win) win.close();
				this.apiFailed(e);
				this.pdf.error = 'PDF не открыт: ' + e.message;
			} finally {
				this.pdf.busy = false;
			}
		},

		// --- справочник
		addElement() {
			const name = this.newName.trim();
			if (!name) return;
			this.catalog.push({ name, symbol: '', header: '', unit: 'мкг/л', pdk: '-', _id: nextId++ });
			this.newName = '';
			const id = this.catalog.at(-1)._id;
			nextTick(() => document.getElementById('symbol-' + id)?.focus());
		},
		moveElement(index, dir) {
			const to = index + dir;
			if (to < 0 || to >= this.catalog.length) return;
			const [e] = this.catalog.splice(index, 1);
			this.catalog.splice(to, 0, e);
			nextTick(() => document.getElementById(`el-${dir < 0 ? 'up' : 'down'}-${e._id}`)?.focus());
		},
		// Alt+↑/↓ на значке ⋮⋮: фокус остаётся на значке перенесённой строки
		moveByKey(index, dir) {
			const id = this.catalog[index]._id;
			this.moveElementTo(index, index + dir);
			nextTick(() => document.getElementById('handle-' + id)?.focus());
		},
		moveElementTo(from, to) {
			if (from === to || to < 0 || to >= this.catalog.length) return;
			const [e] = this.catalog.splice(from, 1);
			this.catalog.splice(to, 0, e);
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
			e.stopPropagation();
			this.drag.over = index;
		},
		rowDrop(index, e) {
			if (this.drag.from === null) return;
			e.preventDefault();
			e.stopPropagation();
			this.moveElementTo(this.drag.from, index);
			this.dragEnd();
		},
		dragEnd() {
			this.drag.from = null;
			this.drag.over = null;
		},
		focusCatalogProblem(p) {
			document.getElementById(`${p.field === 'header' ? 'header' : 'symbol'}-${p.id}`)?.focus();
		},
		removeElement(index) {
			const [e] = this.catalog.splice(index, 1);
			const neighbour = this.catalog[index] || this.catalog[index - 1];
			nextTick(() => (neighbour ? document.getElementById('name-' + neighbour._id) : this.$refs.newName)?.focus());
			this.showToast(`«${e.name}» удалён из справочника`, () => {
				this.catalog.splice(Math.min(index, this.catalog.length), 0, e);
				this.toast = null;
			});
		},
		inFile(e) {
			return this.headers.includes(keyOf(e));
		},

		// --- сохранение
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
			const conflict = this.save.conflict;
			const catalogJson = this.dirtyCatalog && conflict !== 'elements' ? this.catalogJson : null;
			const protocol = this.dirtyProtocol && !this.protocolBlocked ? this.protocol : null;
			const protocolJson = protocol ? this.protocolJson : null;
			if (!catalogJson && !protocol) {
				if (this.save.state === 'saving' || this.save.state === 'error') this.save.state = this.save.conflict ? 'error' : 'saved';
				return;
			}
			this.save.state = 'saving';
			this.save.pending = (async () => {
				if (catalogJson) {
					const { elementsRev } = await api('PUT', 'api/settings', { elements: JSON.parse(catalogJson), elementsRev: this.catalogRev });
					this.catalogRev = elementsRev;
					this.savedCatalog = catalogJson;
				}
				if (protocol) {
					const { protocol: saved } = await api('PUT', `api/protocols/${protocol.id}`, { protocol: JSON.parse(protocolJson), rev: this.protocolRev });
					if (saved.id === this.protocolId) {
						this.protocolRev = saved.rev;
						this.savedProtocol = protocolJson;
						Object.assign(this.protocol, { issuesAt: saved.issuesAt, issued: saved.issued, updatedAt: saved.updatedAt, year: saved.year });
						const item = this.protocols.find((x) => x.id === saved.id);
						if (item) Object.assign(item, this.listItem(saved));
					}
				}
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
						this.save.conflict = e.part || 'protocol';
						this.save.error = e.message;
					} else if (e.status === 423) {
						// протокол выдали, пока шла правка: он закрыт, правка остаётся на странице несохранённой,
						// «Открыть для правки» отправит её. Перечитывать нельзя — затрёт правку
						this.save.conflict = 'issued';
						this.save.error = 'протокол выдан, правки не сохранены';
						if (protocol.id === this.protocolId) this.protocol.issued = true;
					} else if (FINAL_STATUSES.includes(e.status)) {
						this.save.error = e.message;
					} else if (e instanceof AuthError) {
						this.sessionExpired = true;
						this.save.error = 'сессия закончилась. Войдите снова в новой вкладке, правки сохранятся';
					} else if (e.status === 404) {
						this.save.state = 'idle';
						this.save.error = '';
						this.protocol = null;
						this.protocolId = null;
						this.showToast(e.message);
						api('GET', 'api/protocols').then((d) => this.applyProtocols(d)).catch(() => {});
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
		async saveNow() {
			const pending = () => this.save.timer || this.save.pending
				|| (this.dirtyCatalog && this.save.conflict !== 'elements') || (this.dirtyProtocol && !this.protocolBlocked);
			for (let i = 0; i < 5 && pending(); i++) {
				await this.flushSave();
				if (this.save.state === 'error' && !this.save.conflict) return false;
			}
			if (this.save.conflict) return !pending();
			return this.save.state !== 'error';
		},

		// --- мелочи
		isDate(v) {
			return isDate(v);
		},
		openPicker(e) {
			if (e.target.readOnly || e.target.disabled) return;
			try {
				e.target.showPicker();
			} catch (err) {}
		},
		// календарь браузера работает с гггг-мм-дд, в данных и протоколе — дд.мм.гггг
		toIsoDate(v) {
			const m = /^\s*(\d{2})\.(\d{2})\.(\d{4})\s*$/.exec(String(v ?? ''));
			return m ? `${m[3]}-${m[2]}-${m[1]}` : '';
		},
		fromIsoDate(v) {
			const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(v ?? ''));
			return m ? `${m[3]}.${m[2]}.${m[1]}` : '';
		},
		formatTime(iso) {
			if (!iso) return '';
			const date = new Date(iso);
			const year = date.getFullYear() === new Date().getFullYear() ? undefined : 'numeric';
			return date.toLocaleString('ru-RU', { day: 'numeric', month: 'long', year, hour: '2-digit', minute: '2-digit' });
		},
		plural(n, kind) {
			return `${n} ${WORDS[kind][PLURAL.select(n)]}`;
		},
		uploadName(id) {
			return this.uploads.find((u) => u.id === id)?.name || 'загрузка удалена';
		},
		say(text) {
			this.announce = '';
			nextTick(() => (this.announce = text));
		},
		// protocolId — «Вернуть» относится к этому протоколу: уведомление уходит, когда открыт другой
		showToast(text, undo, protocolId = null) {
			clearTimeout(this.toastTimer);
			this.toast = { text, undo, protocolId };
			this.toastTimer = setTimeout(() => (this.toast = null), undo ? TOAST_UNDO_MS : TOAST_MS);
			if (undo) this.say(text + '. Вернуть — Ctrl+Z или кнопка «Вернуть» в уведомлении');
		},
		pauseToast() {
			clearTimeout(this.toastTimer);
		},
		resumeToast() {
			if (this.toast) this.toastTimer = setTimeout(() => (this.toast = null), this.toast.undo ? TOAST_UNDO_MS : TOAST_MS);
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
			const blocked = this.save.conflict && (this.dirtyCatalog || this.dirtyProtocol);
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
