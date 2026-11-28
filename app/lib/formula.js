// Вычислитель формул Excel для ячеек вроде солёности и фосфата: арифметика, сравнения, &,
// ссылки и диапазоны, функции из FUNCTIONS. Формулу с чем-то другим не считаем — FormulaError.

class FormulaError extends Error {
	constructor(code) {
		super(code);
		this.code = code;
	}
}

const colNumber = (letters) => [...letters.toUpperCase()].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0);
const colLetters = (n) => {
	let s = '';
	for (; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
	return s;
};

const TOKEN = new RegExp([
	/\s*/.source,
	'(?:',
	/(\d+(?:\.\d+)?(?:[eE][-+]?\d+)?)/.source,
	/|"((?:[^"]|"")*)"/.source,
	/|((?:'(?:[^']|'')+'|[\p{L}_][\p{L}\d_.]*)!)?\$?([A-Za-z]{1,3})\$?(\d+)(?![\p{L}\d_(])/.source,
	/|([\p{L}_][\p{L}\d_.]*)/.source,
	/|(<>|<=|>=|[-+*/^&=<>(),:%])/.source,
	')',
].join(''), 'uy');

const tokenize = (formula) => {
	const src = String(formula).replace(/^=/, '').trimEnd();
	const tokens = [];
	TOKEN.lastIndex = 0;
	while (TOKEN.lastIndex < src.length) {
		const m = TOKEN.exec(src);
		if (!m) throw new FormulaError('#NAME?');
		if (m[1] !== undefined) tokens.push({ type: 'num', value: Number(m[1]) });
		else if (m[2] !== undefined) tokens.push({ type: 'str', value: m[2].replace(/""/g, '"') });
		else if (m[4] !== undefined) {
			const sheet = m[3] ? m[3].slice(0, -1).replace(/^'(.*)'$/, '$1').replace(/''/g, "'") : null;
			tokens.push({ type: 'ref', sheet, col: colNumber(m[4]), row: Number(m[5]) });
		} else if (m[6] !== undefined) tokens.push({ type: 'name', value: m[6].toUpperCase().replace(/^_XLFN\./, '') });
		else tokens.push({ type: 'op', value: m[7] });
	}
	return tokens;
};

const BINARY_LEVELS = [['=', '<>', '<', '>', '<=', '>='], ['&'], ['+', '-'], ['*', '/'], ['^']];

const parse = (tokens) => {
	let pos = 0;
	const isOp = (...ops) => tokens[pos] && tokens[pos].type === 'op' && ops.includes(tokens[pos].value);
	const expect = (op) => {
		if (!isOp(op)) throw new FormulaError('#NAME?');
		pos++;
	};

	const binary = (level) => {
		if (level === BINARY_LEVELS.length) return unary();
		let left = binary(level + 1);
		while (isOp(...BINARY_LEVELS[level])) {
			const op = tokens[pos++].value;
			left = { type: 'binary', op, left, right: binary(level + 1) };
		}
		return left;
	};
	const unary = () => {
		if (isOp('-', '+')) {
			const op = tokens[pos++].value;
			return { type: 'unary', op, arg: unary() };
		}
		let node = primary();
		while (isOp('%')) {
			pos++;
			node = { type: 'percent', arg: node };
		}
		return node;
	};
	const primary = () => {
		const t = tokens[pos++];
		if (!t) throw new FormulaError('#NAME?');
		if (t.type === 'num' || t.type === 'str') return { type: 'value', value: t.value };
		if (t.type === 'ref') {
			if (!isOp(':')) return { type: 'ref', ref: t };
			pos++;
			const to = tokens[pos++];
			if (!to || to.type !== 'ref') throw new FormulaError('#REF!');
			return { type: 'range', from: t, to: { ...to, sheet: t.sheet } };
		}
		if (t.type === 'name') {
			if (t.value === 'TRUE' || t.value === 'FALSE') return { type: 'value', value: t.value === 'TRUE' };
			expect('(');
			const args = [];
			while (!isOp(')')) {
				if (args.length) expect(',');
				args.push(binary(0));
			}
			pos++;
			return { type: 'call', name: t.value, args };
		}
		if (t.value === '(') {
			const node = binary(0);
			expect(')');
			return node;
		}
		throw new FormulaError('#NAME?');
	};

	const tree = binary(0);
	if (pos !== tokens.length) throw new FormulaError('#NAME?');
	return tree;
};

const toNumber = (v) => {
	if (v == null || v === '') return 0;
	if (typeof v === 'number') return v;
	if (typeof v === 'boolean') return v ? 1 : 0;
	const s = String(v).trim();
	if (s === '' || Number.isNaN(Number(s))) throw new FormulaError('#VALUE!');
	return Number(s);
};
const toText = (v) => (v == null ? '' : typeof v === 'boolean' ? (v ? 'TRUE' : 'FALSE') : String(v));
const toBool = (v) => {
	if (typeof v === 'string') throw new FormulaError('#VALUE!');
	return toNumber(v) !== 0;
};
const finite = (n) => {
	if (!Number.isFinite(n)) throw new FormulaError('#NUM!');
	return n;
};

// Excel сравнивает текст без учёта регистра, а любое число меньше любого текста
const compare = (a, b) => {
	a = a ?? (typeof b === 'string' ? '' : 0);
	b = b ?? (typeof a === 'string' ? '' : 0);
	if (typeof a === 'string' && typeof b === 'string') return a.toLowerCase().localeCompare(b.toLowerCase());
	if (typeof a === 'string') return 1;
	if (typeof b === 'string') return -1;
	return toNumber(a) - toNumber(b);
};
const COMPARE = { '=': (c) => c === 0, '<>': (c) => c !== 0, '<': (c) => c < 0, '>': (c) => c > 0, '<=': (c) => c <= 0, '>=': (c) => c >= 0 };

const ARITHMETIC = {
	'+': (a, b) => a + b,
	'-': (a, b) => a - b,
	'*': (a, b) => a * b,
	'/': (a, b) => {
		if (b === 0) throw new FormulaError('#DIV/0!');
		return a / b;
	},
	'^': (a, b) => finite(a ** b),
};

// ROUND в Excel округляет половину от нуля; toPrecision убирает хвосты вроде 2.675 → 2.67499…
const round = (x, digits) => {
	const f = 10 ** digits;
	return (Math.sign(x) * Math.round(Number((Math.abs(x) * f).toPrecision(15)))) / f;
};

// Как в Excel: из диапазона агрегаты берут только числа, одиночный аргумент приводят к числу
const numbersOf = (values) => values.flatMap((v) => (Array.isArray(v) ? v.flat().filter((x) => typeof x === 'number') : [toNumber(v)]));
const nonEmpty = (nums, code) => {
	if (!nums.length) throw new FormulaError(code);
	return nums;
};

const FUNCTIONS = {
	SUM: (values) => numbersOf(values).reduce((s, v) => s + v, 0),
	AVERAGE: (values) => {
		const nums = nonEmpty(numbersOf(values), '#DIV/0!');
		return nums.reduce((s, v) => s + v, 0) / nums.length;
	},
	MIN: (values) => nonEmpty(numbersOf(values), '#VALUE!').reduce((a, b) => Math.min(a, b)),
	MAX: (values) => nonEmpty(numbersOf(values), '#VALUE!').reduce((a, b) => Math.max(a, b)),
	ROUND: ([x, digits]) => round(toNumber(x), Math.trunc(toNumber(digits))),
	INT: ([x]) => Math.floor(toNumber(x)),
	ABS: ([x]) => Math.abs(toNumber(x)),
	SQRT: ([x]) => finite(Math.sqrt(toNumber(x))),
	LOG10: ([x]) => finite(Math.log10(toNumber(x))),
	AND: (values) => values.flat(2).every(toBool),
	OR: (values) => values.flat(2).some(toBool),
	NOT: ([x]) => !toBool(x),
};

// Диапазон больше — #REF!: формулы лаборатории берут пару ячеек, а A1:A1048576 повесил бы сервер
const MAX_RANGE_CELLS = 10000;

// getCell(sheet, col, row) отдаёт значение ячейки; ячейку с формулой он считает сам
const evaluate = (formula, { sheet, getCell }) => {
	const cell = (ref) => getCell(ref.sheet || sheet, colLetters(ref.col), ref.row);
	const range = ({ from, to }) => {
		const size = (Math.abs(to.row - from.row) + 1) * (Math.abs(to.col - from.col) + 1);
		if (size > MAX_RANGE_CELLS) throw new FormulaError('#REF!');
		const rows = [];
		for (let r = Math.min(from.row, to.row); r <= Math.max(from.row, to.row); r++) {
			const line = [];
			for (let c = Math.min(from.col, to.col); c <= Math.max(from.col, to.col); c++) line.push(cell({ sheet: from.sheet, col: c, row: r }));
			rows.push(line);
		}
		return rows;
	};

	const LAZY = {
		IF: ([cond, yes, no]) => (toBool(run(cond)) ? (yes ? run(yes) : 0) : no ? run(no) : false),
		IFERROR: ([value, fallback]) => {
			try {
				return run(value);
			} catch (e) {
				if (e instanceof FormulaError) return fallback ? run(fallback) : '';
				throw e;
			}
		},
	};

	const scalar = (v) => (Array.isArray(v) ? v[0][0] : v);
	const run = (node) => {
		switch (node.type) {
			case 'value': return node.value;
			case 'ref': return cell(node.ref);
			case 'range': return range(node);
			case 'percent': return toNumber(scalar(run(node.arg))) / 100;
			case 'unary': return node.op === '-' ? -toNumber(scalar(run(node.arg))) : scalar(run(node.arg));
			case 'binary': {
				const a = scalar(run(node.left)), b = scalar(run(node.right));
				if (COMPARE[node.op]) return COMPARE[node.op](compare(a, b));
				if (node.op === '&') return toText(a) + toText(b);
				return ARITHMETIC[node.op](toNumber(a), toNumber(b));
			}
			case 'call': {
				if (LAZY[node.name]) return LAZY[node.name](node.args);
				if (!FUNCTIONS[node.name]) throw new FormulaError('#NAME?');
				return FUNCTIONS[node.name](node.args.map(run));
			}
		}
		throw new FormulaError('#NAME?');
	};

	return scalar(run(parse(tokenize(formula))));
};

module.exports = { evaluate, FormulaError, MAX_RANGE_CELLS };
