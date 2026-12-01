// API протокола КХА под /kha: справочник элементов, загрузки Excel, протоколы и их PDF.
// Каркас (вход, Origin, сессия, оформление) — из lib/web.js, его роутер приходит в router.

const express = require('express');
const {
	BUSY_TEXT, UploadError, isObject, fail, failText, positiveInt, fileName, sendFile, serialPdf, readXlsx, xlsxBody, uploadName,
} = require('../web');
const { ConflictError } = require('../db');
const { LockedError } = require('./store');
const { parseWorkbook } = require('./excel');
const { newProtocol, applyEdit, addSamples, refreshSamples, InputError, yearOf, todayRu, suggestedFirst } = require('./protocol');
const { renderProtocol, TooLongError } = require('./pdf');
const { keyOf, pdfName, MAX_ELEMENTS } = require('../../public/kha-shared');

const GONE = 'Протокол удалён или не найден';
const UPLOAD_GONE = 'Загрузка удалена или не найдена. Откройте последнюю';
const LOCKED = 'Протокол выдан и закрыт для правок. Нажмите «Открыть для правки»';
const CONFLICT = 'Протокол изменили в другой вкладке. Обновите данные, чтобы увидеть правки';
const NUMBER_TEXT = 'Номер протокола — целое число от 1 до 99999';
const validNumber = (n) => Number.isInteger(n) && n >= 1 && n <= 99999;
// Разобранная загрузка в базе: 59 элементов × 500 проб — около 1 МБ; больше — не таблица лаборатории
const MAX_PARSED_BYTES = 2 * 1024 * 1024;
const validRows = (rows) => Array.isArray(rows) && rows.length > 0 && rows.length <= 500 && rows.every((r) => Number.isInteger(r) && r > 0);

const khaRouter = ({ router, store, history }) => {
	// Ошибки хранилища → ответ: чужая правка — 409, выданный протокол — 423, неверный ввод — 400
	const guarded = (handler) => async (req, res, next) => {
		try {
			await handler(req, res);
		} catch (e) {
			if (e instanceof ConflictError) return res.status(409).json({ message: CONFLICT, conflict: 'protocol' });
			if (e instanceof LockedError) return fail(res, 423, LOCKED);
			if (e instanceof InputError) return fail(res, 400, e.message);
			next(e);
		}
	};
	const uploadOf = (id) => positiveInt(id) && store.getUpload(positiveInt(id));

	router.get('/api/settings', (req, res) => res.json(store.getSettings()));

	router.put('/api/settings', express.json({ limit: '1mb' }), guarded((req, res) => {
		const { elements, elementsRev } = isObject(req.body) ? req.body : {};
		const valid = Array.isArray(elements) && elements.length <= MAX_ELEMENTS && elements.every(isObject) && Number.isInteger(elementsRev);
		if (!valid) return fail(res, 400, 'Неверный формат справочника');
		try {
			res.json({ elementsRev: store.saveElements(elements, elementsRev) });
		} catch (e) {
			if (e instanceof ConflictError) return res.status(409).json({ message: 'Справочник изменили в другой вкладке. Обновите данные', conflict: 'elements' });
			throw e;
		}
	}));

	router.get('/api/uploads', (req, res) => {
		const uploads = store.listUploads();
		const current = uploads[0] && store.getUpload(uploads[0].id);
		res.json({ uploads, headers: current ? current.parsed.headers : [], ...history });
	});

	router.post('/api/uploads', xlsxBody(), async (req, res) => {
		let parsed;
		try {
			parsed = await readXlsx(req.body, parseWorkbook);
		} catch (e) {
			if (e instanceof UploadError) return fail(res, e.status, e.message);
			throw e;
		}
		if (!parsed.rows.length) {
			return fail(res, 400, `На первой вкладке${parsed.sheet ? ` «${parsed.sheet}»` : ''} не нашлось проб: нужны подписи элементов в строке 1, маркировка в столбце A и значения в строках ниже`);
		}
		const json = JSON.stringify(parsed);
		if (Buffer.byteLength(json) > MAX_PARSED_BYTES) {
			return fail(res, 400, 'На первой вкладке слишком много данных. Оставьте на ней только таблицу результатов: подписи элементов, маркировки и значения');
		}
		const upload = store.addUpload({ name: uploadName(req), xlsx: req.body, parsed: json });
		const removed = store.prune(history);
		res.status(201).json({ upload, removed });
	});

	router.delete('/api/uploads/:id', guarded((req, res) => {
		const id = positiveInt(req.params.id);
		try {
			if (!id || !store.deleteUpload(id)) return fail(res, 404, UPLOAD_GONE);
		} catch (e) {
			if (e instanceof ConflictError) return fail(res, 409, 'Последнюю загрузку удалить нельзя');
			throw e;
		}
		res.status(204).end();
	}));

	// Пробы загрузки: сколько элементов с данными и в каких протоколах уже есть эта маркировка.
	// Предупреждения — по текущему справочнику: столбцы, которых нет в нём, и элементы без столбца
	router.get('/api/uploads/:id/samples', (req, res) => {
		const upload = uploadOf(req.params.id);
		if (!upload) return fail(res, 404, UPLOAD_GONE);
		const protocols = store.listProtocols();
		const { elements } = store.getSettings();
		const keys = new Set(elements.map(keyOf));
		const headers = upload.parsed.headers;
		res.json({
			upload: upload.meta,
			sheet: upload.parsed.sheet,
			samples: upload.parsed.rows.map((r) => ({
				row: r.row,
				mark: r.mark,
				filled: Object.values(r.values).filter((v) => v !== null).length,
				protocols: protocols.filter((p) => p.marks.includes(r.mark)).map((p) => ({ id: p.id, number: p.number, year: p.year })),
			})),
			unknownHeaders: headers.filter((h) => !keys.has(h)),
			missingElements: elements.filter((e) => !headers.includes(keyOf(e))).map((e) => e.name),
			duplicates: upload.parsed.duplicates,
			tooMany: upload.parsed.tooMany,
		});
	});

	// Номер для нового протокола: год — сегодняшний по Москве; number null — первый в году, его спрашивают.
	// suggest — что подставить в вопрос: для года, с которого лаборатория перешла на сайт, — её следующий номер
	const nextOf = () => {
		const year = yearOf(todayRu());
		return { year, number: store.nextNumber(year), suggest: suggestedFirst(year) };
	};
	router.get('/api/protocols', (req, res) => res.json({ protocols: store.listProtocols(), next: nextOf(), trashCount: store.trashCount() }));

	// Корзина: удалённые протоколы; вернуть — POST …/restore, удалить навсегда — DELETE …/forever.
	// Маршрут раньше /api/protocols/:id, иначе «trash» читался бы как номер протокола
	router.get('/api/protocols/trash', (req, res) => res.json({ protocols: store.listTrash() }));

	// Новый протокол из отмеченных проб: поля и галки — из прошлого протокола, номер — следующий по счёту года.
	// Первый протокол года номер не угадывает: его присылает страница
	router.post('/api/protocols', express.json({ limit: '100kb' }), guarded((req, res) => {
		const { uploadId, rows, number } = isObject(req.body) ? req.body : {};
		const upload = uploadOf(uploadId);
		if (!upload) return fail(res, 404, UPLOAD_GONE);
		if (!validRows(rows)) return fail(res, 400, 'Отметьте хотя бы одну пробу');
		if (number !== undefined && !validNumber(number)) return fail(res, 400, NUMBER_TEXT);
		const { elements } = store.getSettings();
		const { year, number: counted } = nextOf();
		const next = number ?? counted;
		if (!next) return res.status(400).json({ message: `Укажите первый номер протокола ${year} года`, needNumber: year });
		if (!validNumber(next)) return fail(res, 400, NUMBER_TEXT);
		const created = store.createProtocol(newProtocol({ previous: store.lastProtocol(), catalog: elements, upload, rows, number: next }));
		store.pruneProtocols(history);
		res.status(201).json({ protocol: created });
	}));

	// PDF и выдача протокола без проб или без отмеченных элементов не имеют смысла
	const unprintable = (p) => (!p.samples.length ? 'В протоколе нет ни одной пробы.' : !p.elements.some((e) => e.included) ? 'В протоколе не отмечен ни один элемент.' : '');

	const protocolOf = (req) => {
		const id = positiveInt(req.params.id);
		const p = id && store.getProtocol(id);
		return p && !p.deleted ? p : null;
	};

	router.get('/api/protocols/:id', (req, res) => {
		const p = protocolOf(req);
		if (!p) return fail(res, 404, GONE);
		res.json({ protocol: p });
	});

	router.put('/api/protocols/:id', express.json({ limit: '2mb' }), guarded((req, res) => {
		const { protocol, rev } = isObject(req.body) ? req.body : {};
		if (!Number.isInteger(rev)) return fail(res, 400, 'Неверный формат протокола');
		const saved = store.updateProtocol(positiveInt(req.params.id), rev, (current) => applyEdit(current, protocol));
		if (!saved) return fail(res, 404, GONE);
		res.json({ protocol: saved });
	}));

	// Пробы из любой загрузки в конец протокола
	router.post('/api/protocols/:id/samples', express.json({ limit: '100kb' }), guarded((req, res) => {
		const { uploadId, rows, rev } = isObject(req.body) ? req.body : {};
		const upload = uploadOf(uploadId);
		if (!upload) return fail(res, 404, UPLOAD_GONE);
		if (!validRows(rows) || !Number.isInteger(rev)) return fail(res, 400, 'Отметьте хотя бы одну пробу');
		let added = 0;
		const saved = store.updateProtocol(positiveInt(req.params.id), rev, (current) => {
			const result = addSamples(current, upload, rows);
			added = result.added;
			return result;
		});
		if (!saved) return fail(res, 404, GONE);
		store.pruneProtocols(history);
		res.json({ protocol: saved, added });

	}));

	// Значения проб из файлов. Без apply — только показать, что изменится и откуда возьмутся пробы;
	// с apply: true — применить. Две ступени: совпавшая маркировка чужого клиента не подтянется молча
	router.post('/api/protocols/:id/refresh', express.json({ limit: '10kb' }), guarded((req, res) => {
		const { rev, apply } = isObject(req.body) ? req.body : {};
		if (!Number.isInteger(rev)) return fail(res, 400, 'Неверный формат запроса');
		// загрузки от новых к старым: проба берётся из самой свежей, где есть её маркировка
		const ids = store.listUploads().map((u) => u.id);
		const report = (r) => ({ changes: r.changes, missing: r.missing, ambiguous: r.ambiguous, sources: r.sources, manual: r.manual });
		if (apply !== true) {
			const current = protocolOf(req);
			if (!current) return fail(res, 404, GONE);
			return res.json({ preview: true, ...report(refreshSamples(current, ids, store.getUpload)) });
		}
		let result;
		const saved = store.updateProtocol(positiveInt(req.params.id), rev, (current) => (result = refreshSamples(current, ids, store.getUpload)));
		if (!saved) return fail(res, 404, GONE);
		res.json({ protocol: saved, ...report(result) });
	}));

	// «Закрыть для правок»: протокол выдан сразу. Без проб или элементов выдавать нечего
	router.post('/api/protocols/:id/issue', (req, res) => {
		const p = protocolOf(req);
		if (!p) return fail(res, 404, GONE);
		const problem = unprintable(p);
		if (problem) return fail(res, 400, problem);
		store.issueNow(p.id);
		res.json({ protocol: store.getProtocol(p.id) });
	});

	router.post('/api/protocols/:id/reopen', (req, res) => {
		const id = positiveInt(req.params.id);
		if (!id || !store.reopen(id)) return fail(res, 404, GONE);
		res.json({ protocol: store.getProtocol(id) });
	});

	router.delete('/api/protocols/:id', guarded((req, res) => {
		const id = positiveInt(req.params.id);
		if (!id || !store.deleteProtocol(id)) return fail(res, 404, GONE);
		res.status(204).end();
	}));

	router.delete('/api/protocols/:id/forever', (req, res) => {
		const id = positiveInt(req.params.id);
		if (!id || !store.purgeProtocol(id)) return fail(res, 404, 'Такого протокола в корзине нет');
		res.status(204).end();
	});

	router.post('/api/protocols/:id/restore', (req, res) => {
		const id = positiveInt(req.params.id);
		if (!id || !store.restoreProtocol(id)) return fail(res, 404, GONE);
		res.json({ protocol: store.getProtocol(id) });
	});

	// Страница отмечает, что специалист открыл PDF: первый раз запускает отсчёт суток до выдачи протокола.
	// Отдельным POST со своей страницы, а не в GET PDF: GET не проверяет Origin и не должен ничего менять
	router.post('/api/protocols/:id/printed', (req, res) => {
		const p = protocolOf(req);
		if (!p) return fail(res, 404, GONE);
		const problem = unprintable(p);
		if (problem) return fail(res, 400, problem);
		store.markPdf(p.id);
		res.json({ protocol: store.getProtocol(p.id) });
	});

	router.get('/api/protocols/:id/pdf', async (req, res) => {
		const p = protocolOf(req);
		if (!p) return failText(res, 404, GONE);
		const problem = unprintable(p);
		if (problem) return failText(res, 400, problem + ' PDF не собран.');
		try {
			const pdf = await serialPdf(() => renderProtocol(p));
			sendFile(res, pdf, { type: 'application/pdf', disposition: 'inline', name: fileName(pdfName(p)) + '.pdf', fallback: 'protocol.pdf' });
		} catch (e) {
			if (e.busy) return failText(res, 503, BUSY_TEXT);
			if (e instanceof TooLongError) return failText(res, 400, e.message + '. Уберите лишние пробы или элементы, сократите тексты.');
			throw e;
		}
	});

	return router;
};

module.exports = { khaRouter };
