const { createApp, nextTick } = Vue;

const XLSX_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const SAVE_DELAY_MS = 800;
const RETRY_S = [5, 15, 30];
const TOAST_MS = 7000;
let nextId = 1;

// В файле настроек и в PDF формулы записаны тегами: SO<sub>4</sub><sup>2-</sup>.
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
const today = () => new Date().toLocaleDateString('ru-RU', { day: '2-digit', month: '2-digit', year: 'numeric' });
const NUMBER = /^\s*-?\d+(?:[.,]\d+)?(?:[eE][-+]?\d+)?\s*$/;

class AuthError extends Error {}

async function api(method, url, body, headers = {}) {
	let res;
	try {
		res = await fetch(url, {
			method,
			headers: body === undefined || body instanceof Blob ? headers : { 'Content-Type': 'application/json', ...headers },
			body: body === undefined || body instanceof Blob ? body : JSON.stringify(body),
		});
	} catch (e) {
		throw new Error('нет связи с сервером');
	}
	if (res.status === 401) throw new AuthError('сессия закончилась');
	const data = res.status === 204 ? null : await res.json().catch(() => null);
	if (!res.ok) throw new Error((data && data.message) || `ошибка сервера (${res.status})`);
	return data;
}

createApp({
	data: () => ({
		loaded: false,
		rep: {},
		arrDiagram: [],
		excel: null,
		preview: null,
		previewIds: [],
		// unsaved: правки есть, но автосохранение не запланировано (например, сегодняшняя дата при открытии)
		save: { state: 'idle', error: '', version: 0, timer: null, pending: null, queued: false, retry: 0, unsaved: false },
		sessionExpired: false,
		upload: { busy: false, name: '', error: '' },
		pdf: { busy: false, error: '' },
		dropOver: false,
		drag: { from: null, over: null },
		newName: '',
		toast: null,
		announce: '',
	}),

	computed: {
		saveText() {
			return { idle: '', saving: 'Сохраняю…', saved: 'Все изменения сохранены', error: 'Не сохранено: ' + this.save.error }[this.save.state];
		},
		counts() {
			const c = { ok: 0, high: 0, low: 0, below: 0, nodata: 0, invalid: 0 };
			for (const row of (this.preview && this.preview.rows) || []) c[row.status || 'invalid']++;
			return c;
		},
		previewById() {
			const map = new Map();
			if (this.preview) this.previewIds.forEach((id, i) => map.set(id, this.preview.rows[i]));
			return map;
		},
		dirty() {
			return this.save.unsaved || !!this.save.timer || !!this.save.pending || this.save.state === 'error';
		},
	},

	async mounted() {
		try {
			const state = await api('GET', '/api/state');
			this.rep = { ...state.rep, date: today() };
			this.save.unsaved = this.rep.date !== state.rep.date;
			this.arrDiagram = state.arrDiagram.map(withId);
			this.excel = state.excel;
			this.setPreview(state.preview);
			this.loaded = true;
			await nextTick();
			this.$watch(() => [this.rep, this.arrDiagram], () => this.scheduleSave(), { deep: true });
		} catch (e) {
			if (e instanceof AuthError) return location.replace('/login');
			this.save.state = 'error';
			this.save.error = 'не удалось загрузить данные (' + e.message + '), обновите страницу';
		}
		window.addEventListener('beforeunload', (e) => {
			if (!this.dirty) return;
			e.preventDefault();
			e.returnValue = '';
		});
		window.addEventListener('online', () => this.save.state === 'error' && this.flushSave());
		// файл, брошенный мимо зоны загрузки, браузер иначе откроет вместо страницы
		const isFileDrag = (e) => e.dataTransfer && Array.from(e.dataTransfer.types || []).includes('Files');
		window.addEventListener('dragover', (e) => isFileDrag(e) && e.preventDefault());
		window.addEventListener('drop', (e) => {
			if (isFileDrag(e)) e.preventDefault();
			this.dropOver = false;
		});
	},

	methods: {
		setPreview(preview, ids) {
			this.preview = preview;
			this.previewIds = ids || this.arrDiagram.map((r) => r._id);
		},
		rowPreview(index) {
			return this.previewById.get(this.arrDiagram[index]._id) || null;
		},
		chipKind(status) {
			return { ok: 'ok', high: 'warn', low: 'warn', below: 'quiet', nodata: 'empty' }[status] || 'bad';
		},
		isNum(v) {
			return v === '' || v == null || NUMBER.test(String(v));
		},
		plain(name) {
			return String(name || '').replace(/<[^>]*>/g, '') || 'элемент';
		},
		formatTime(iso) {
			return new Date(iso).toLocaleString('ru-RU', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });
		},
		say(text) {
			this.announce = '';
			nextTick(() => (this.announce = text));
		},

		scheduleSave() {
			if (this.save.state !== 'error') this.save.state = 'saving';
			clearTimeout(this.save.timer);
			this.save.timer = setTimeout(() => this.flushSave(), SAVE_DELAY_MS);
		},
		// Один запрос за раз; правки, сделанные во время запроса, уходят следующим
		async flushSave() {
			clearTimeout(this.save.timer);
			this.save.timer = null;
			if (this.save.pending) {
				this.save.queued = true;
				return this.save.pending;
			}
			const ids = this.arrDiagram.map((r) => r._id);
			const body = { rep: this.rep, arrDiagram: this.arrDiagram.map(withoutId) };
			this.save.unsaved = false;
			this.save.state = 'saving';
			this.save.pending = api('PUT', '/api/settings', body)
				.then((data) => {
					this.setPreview(data.preview, ids);
					this.save.version++;
					this.save.retry = 0;
					this.sessionExpired = false;
					if (!this.save.queued && !this.save.timer) {
						this.save.state = 'saved';
						this.say('Изменения сохранены');
					}
				})
				.catch((e) => {
					this.save.unsaved = true;
					this.save.state = 'error';
					if (e instanceof AuthError) {
						this.sessionExpired = true;
						this.save.error = 'сессия закончилась. Войдите снова в новой вкладке, правки сохранятся';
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
			for (let i = 0; i < 5 && (this.save.unsaved || this.save.timer || this.save.pending); i++) {
				await this.flushSave();
				if (this.save.state === 'error') return false;
			}
			return this.save.state !== 'error';
		},

		async openPdf() {
			if (!this.excel) return;
			this.pdf.error = '';
			// окно открываем сразу в обработчике клика, иначе браузер заблокирует его как всплывающее
			const win = window.open('', '_blank');
			if (win) win.document.title = win.document.body.textContent = 'Готовлю отчёт…';
			this.pdf.busy = true;
			try {
				if (!(await this.saveNow())) {
					if (win) win.close();
					this.pdf.error = 'PDF не открыт: изменения не сохранились (' + this.save.error + ')';
					return;
				}
				const url = '/api/pdf?v=' + this.save.version;
				if (win) win.location.replace(url);
				else this.pdf.error = 'Браузер заблокировал новое окно. Разрешите всплывающие окна для этого сайта';
			} finally {
				this.pdf.busy = false;
			}
		},

		onPick(e) {
			const file = e.target.files[0];
			e.target.value = '';
			if (file && !this.upload.busy) this.sendExcel(file);
		},
		onDrop(e) {
			this.dropOver = false;
			this.drag.over = null;
			const file = e.dataTransfer.files[0];
			if (file && !this.upload.busy) this.sendExcel(file);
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
				if (!(await this.saveNow())) throw new Error('сначала нужно сохранить изменения: ' + this.save.error);
				const ids = this.arrDiagram.map((r) => r._id);
				const data = await api('PUT', '/api/excel', new Blob([file], { type: XLSX_TYPE }), {
					'Content-Type': XLSX_TYPE,
					'X-File-Name': encodeURIComponent(file.name),
				});
				this.excel = data.excel;
				this.setPreview(data.preview, ids);
				this.save.version++;
				this.say(`Файл ${file.name} загружен. Можно открывать PDF`);
				await nextTick();
				this.$refs.pdfButton?.focus();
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
				name, page: last.page || 'Results', col: 'B', row: '4', factor: '1',
				unit: last.unit || 'мг/л', min: '0', max: '1000', ocean: '', margin: '0',
			}));
			this.newName = '';
			const id = this.arrDiagram[this.arrDiagram.length - 1]._id;
			nextTick(() => document.getElementById('col-' + id)?.focus());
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
			this.toastTimer = setTimeout(() => (this.toast = null), TOAST_MS);
		},
		pauseToast() {
			clearTimeout(this.toastTimer);
		},
		resumeToast() {
			if (this.toast) this.toastTimer = setTimeout(() => (this.toast = null), TOAST_MS);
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

		async logout() {
			await this.saveNow();
			await api('POST', '/api/logout').catch(() => {});
			location.replace('/login');
		},
	},
}).mount('#app');
