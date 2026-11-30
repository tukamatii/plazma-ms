// Протокол КХА: правила, общие для страницы и PDF (принцип IV — один расчёт для предпросмотра и печати).
// Файл и подключается на странице (/kha/assets/kha-shared.js), и читается сервером через require.

(function (root) {
	const EMPTY = 'не опр.';
	// Проб в одной таблице PDF: столбцы проб фиксированной ширины на книжном A4
	const PER_TABLE = 8;
	const MAX_SAMPLES = 40;
	const MAX_ELEMENTS = 100;
	// Ширина, которую в PDF делят столбцы проб одной таблицы (pt), и самый мелкий кегль значения
	const SAMPLES_WIDTH = 303;
	const MIN_VALUE_PT = 4;
	// Длины полей справочника: короткие поля печатаются в узких столбцах PDF
	const ELEMENT_LIMITS = { name: 150, symbol: 20, header: 30, unit: 30, pdk: 30 };
	const DATE = /^(\d{2})\.(\d{2})\.(\d{4})$/;

	// 5.4e-4 → «0.00054»: без экспоненты, как General в Excel
	const plainDecimal = (n) => {
		const s = String(n);
		const m = /^(-?)(\d)(?:\.(\d+))?e([-+]\d+)$/.exec(s);
		if (!m) return s;
		const digits = m[2] + (m[3] || ''), exp = Number(m[4]);
		if (exp < 0) return `${m[1]}0.${'0'.repeat(-exp - 1)}${digits}`;
		return m[1] + (digits.length > exp + 1 ? `${digits.slice(0, exp + 1)}.${digits.slice(exp + 1)}` : digits + '0'.repeat(exp + 1 - digits.length));
	};

	// Значение ячейки как его показывает Excel в формате General: до 10 значащих цифр, без округления
	// результата прибора сверх этого (0.25600000000000001 → 0.256). Текст «< 0.03» — как есть. Пусто — null
	const formatValue = (v) => {
		if (typeof v === 'number') return Number.isFinite(v) ? plainDecimal(Number(v.toPrecision(10))) : null;
		if (v == null) return null;
		const text = String(v).trim();
		return text === '' ? null : text;
	};

	// Столбец файла, из которого элемент берёт значение: подпись в строке 1, по умолчанию — символ элемента
	const keyOf = (element) => String(element.header || element.symbol || '').trim();

	// Только собственные свойства: элемент с символом «toString» не должен печатать функцию из прототипа
	const own = (obj, key) => (obj && Object.prototype.hasOwnProperty.call(obj, key) ? obj[key] : undefined);

	// Что печатается в ячейке пробы: правка специалиста, иначе значение из файла, иначе «не опр.»
	const cellText = (sample, element) => {
		const key = keyOf(element);
		const manual = own(sample.manual, key);
		if (manual != null && String(manual).trim() !== '') return String(manual).trim();
		return formatValue(own(sample.values, key)) ?? EMPTY;
	};

	// Поместится ли значение в ячейку PDF кеглем не меньше pt, когда в таблице count проб: оценка с запасом —
	// символ не шире 0.56 кегля (цифры Times — 0.5). PDF уменьшает кегль до MIN_VALUE_PT, но мельче 7 pt
	// читать уже трудно — страница подсвечивает такие значения заранее
	const READABLE_PT = 7;
	const fitsCell = (text, count, pt = READABLE_PT) => String(text).length * 0.56 * pt <= SAMPLES_WIDTH / Math.max(count || 1, 1) - 4;

	const toNumber = (text) => {
		const s = String(text ?? '').replace(/\s/g, '').replace(',', '.');
		return /^-?\d+(?:\.\d+)?(?:e[-+]?\d+)?$/i.test(s) ? Number(s) : NaN;
	};

	// Выше ПДК: число в ячейке больше числа ПДК. «< 0.03», «-» и текст — не превышение
	const exceeds = (text, pdk) => {
		const value = toNumber(text), limit = toNumber(pdk);
		return Number.isFinite(value) && Number.isFinite(limit) && value > limit;
	};

	// Пробы по таблицам поровну: 10 → [5, 5], 17 → [6, 6, 5]
	const splitTables = (count, perTable = PER_TABLE) => {
		if (count <= 0) return [];
		const tables = Math.ceil(count / perTable);
		const base = Math.floor(count / tables), extra = count % tables;
		return Array.from({ length: tables }, (_, i) => base + (i < extra ? 1 : 0));
	};

	const UNITS = { один: 1, одна: 1, одно: 1, два: 2, две: 2, три: 3, четыре: 4, пять: 5, шесть: 6, семь: 7, восемь: 8, девять: 9 };
	const TEENS = {
		десять: 10, одиннадцать: 11, двенадцать: 12, тринадцать: 13, четырнадцать: 14, пятнадцать: 15, шестнадцать: 16, семнадцать: 17,
		восемнадцать: 18, девятнадцать: 19,
	};
	const TENS = { двадцать: 20, тридцать: 30, сорок: 40 };
	// Число проб из текста «Количество проб» — то, что стоит прямо перед словом «образец» или «проба»:
	// «Один образец в пробирке 10 мл» — 1, «Два образца по 15 мл» — 2, «двадцать пять проб» — 25.
	// Цифры при объёме и массе не считаются; числа перед нужным словом нет — null, проверки нет
	// «пробирка» — не проба: у «пробы» только свои окончания
	const SAMPLE_WORD = /^(образ|проб(а|ы|е|у|ой|ам|ами|ах)?$)/;
	const countIn = (text) => {
		const words = String(text ?? '').toLowerCase().split(/[^0-9а-яё]+/).filter(Boolean);
		for (let i = 0; i < words.length; i++) {
			if (!SAMPLE_WORD.test(words[i]) || i === 0) continue;
			const prev = words[i - 1], before = words[i - 2];
			if (/^\d+$/.test(prev)) return Number(prev);
			if (UNITS[prev] && TENS[before]) return TENS[before] + UNITS[prev];
			if (TENS[prev] || TEENS[prev] || UNITS[prev]) return TENS[prev] || TEENS[prev] || UNITS[prev];
		}
		return null;
	};

	const isDate = (v) => {
		const m = DATE.exec(String(v ?? '').trim());
		if (!m) return false;
		const d = new Date(Date.UTC(+m[3], m[2] - 1, +m[1]));
		return d.getUTCDate() === +m[1] && d.getUTCMonth() === m[2] - 1;
	};

	const FIELD_LABELS = {
		sampleName: '1. Наименование (описание) образца',
		customer: '2. Предъявитель образцов (заказчик)',
		count: '3. Количество проб',
		document: '4. Сопроводительный документ',
		received: '5. Дата поступления образца',
		preparation: '6. Пробоподготовка',
		analysed: '7. Дата проведения анализа',
		equipment: '8. Оборудование',
		method: '9. Нормативная документация (НД на методику)',
	};

	// Даты 5 и 7, перешедшие из прошлого протокола и ещё не проверенные. Раньше было одно true на обе
	const DATE_KEYS = ['received', 'analysed'];
	const datesToCheck = (p) => (p.datesToCheck === true ? DATE_KEYS : Array.isArray(p.datesToCheck) ? DATE_KEYS.filter((k) => p.datesToCheck.includes(k)) : []);

	// Что стоит проверить перед PDF: [{ field, text, hint }]. text — пункт списка «Перед PDF проверьте»,
	// hint — что написать под самим полем. PDF собирается всё равно — это подсказки
	const EMPTY_HINT = 'Не заполнено: в PDF здесь будет пусто';
	const DATE_HINT = 'Нужна дата вида 28.11.2026';
	const problems = (p) => {
		const list = [];
		const add = (field, text, hint) => list.push({ field, text, hint });
		const f = p.fields || {};
		if (!Number.isInteger(p.number) || p.number < 1) add('number', 'номер протокола', 'Нужно целое число от 1 до 99999');
		if (!isDate(p.date)) add('date', 'дата протокола', DATE_HINT);
		if (!String(f.customer ?? '').trim()) add('customer', 'предъявитель', 'Не заполнено: в PDF будет пусто, в имени файла не будет фамилии');
		const samples = (p.samples || []).length;
		if (!String(f.count ?? '').trim()) add('count', 'количество проб', EMPTY_HINT);
		else if (countIn(f.count) !== null && countIn(f.count) !== samples) {
			add('count', `в «Количестве проб» ${countIn(f.count)}, а проб ${samples}`,
				`Здесь написано ${countIn(f.count)}, а проб в протоколе ${samples}. Исправьте текст или состав проб`);
		}
		for (const key of ['received', 'analysed']) {
			const name = FIELD_LABELS[key].replace(/^\d\. /, '').toLowerCase();
			if (!String(f[key] ?? '').trim()) add(key, name, EMPTY_HINT);
			else if (!isDate(f[key])) add(key, `${name}: нужна дата вида 28.11.2026`, DATE_HINT);
		}
		for (const key of datesToCheck(p)) {
			add(key, `${FIELD_LABELS[key].replace(/^\d\. /, '').toLowerCase()} перешла из прошлого протокола — проверьте её`, 'Перешла из прошлого протокола — проверьте');
		}
		if (!samples) add('samples', 'нет ни одной пробы');
		if (!(p.elements || []).some((e) => e.included)) add('elements', 'не отмечен ни один элемент');
		return list;
	};

	// «2026_11_28_Иванов_ПКХА_31_26»: дата протокола, фамилия предъявителя (первое слово), номер и год
	const pdfName = (p) => {
		const m = DATE.exec(String(p.date ?? '').trim());
		const day = m ? `${m[3]}_${m[2]}_${m[1]}` : '';
		const surname = String((p.fields && p.fields.customer) ?? '').trim().split(/\s+/)[0].replace(/[.,]+$/, '');
		const yy = String(p.year ?? (m ? m[3] : '')).slice(-2);
		return [day, surname, 'ПКХА', p.number, yy].filter((x) => x !== '' && x != null).join('_');
	};

	const api = {
		EMPTY, PER_TABLE, MAX_SAMPLES, MAX_ELEMENTS, SAMPLES_WIDTH, MIN_VALUE_PT, ELEMENT_LIMITS, FIELD_LABELS,
		keyOf, own, formatValue, cellText, fitsCell, exceeds, splitTables, countIn, isDate, datesToCheck, problems, pdfName,
	};
	if (typeof module === 'object' && module.exports) module.exports = api;
	else root.khaShared = api;
})(this);
