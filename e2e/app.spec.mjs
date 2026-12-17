// Сквозная проверка собранного образа перед публикацией: вход, загрузка Excel из app/test/fixtures,
// страницы /sea/ и /kha/ без ошибок в консоли и нарушений CSP, PDF и ZIP. Данные — обезличенные fixtures.
import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';

const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const fixtures = path.resolve(process.env.FIXTURES || '../app/test/fixtures');
const user = process.env.APP_USER || 'lab';
const password = process.env.APP_PASSWORD || 'test';

const watch = (page) => {
	const problems = [];
	page.on('console', (m) => {
		if (m.type() === 'error' || m.type() === 'warning') problems.push(`${m.type()}: ${m.text()}`);
	});
	page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
	return problems;
};

test.beforeEach(async ({ page }) => {
	await page.addInitScript(() =>
		document.addEventListener('securitypolicyviolation', (e) =>
			console.error(`CSP ${e.violatedDirective} ${e.blockedURI}`),
		),
	);
});

test('страница входа и стартовая без ошибок', async ({ page, baseURL }) => {
	const problems = watch(page);
	await page.goto('/sea/login');
	await expect(page.locator('input[type=password]')).toBeVisible();
	const login = await page.request.post('/sea/api/login', { data: { user, password }, headers: { Origin: baseURL } });
	expect(login.status()).toBe(204);
	await page.goto('/');
	await expect(page.getByText('Морская вода')).toBeVisible();
	expect(problems).toEqual([]);
});

test('загрузка Excel, страницы анализов, PDF и ZIP', async ({ page, baseURL }) => {
	const problems = watch(page);
	const api = page.request;
	const login = await api.post('/sea/api/login', { data: { user, password }, headers: { Origin: baseURL } });
	expect(login.status()).toBe(204);

	for (const [app, file] of [['sea', 'results.xlsx'], ['kha', 'kha.xlsx']]) {
		const res = await api.post(`/${app}/api/uploads`, {
			data: fs.readFileSync(path.join(fixtures, file)),
			headers: { 'Content-Type': XLSX, 'X-File-Name': file, Origin: baseURL },
		});
		expect(res.status(), `${app}: ${await res.text()}`).toBeLessThan(300);
	}

	for (const app of ['sea', 'kha']) {
		await page.goto(`/${app}/`);
		const root = page.locator('#app');
		await expect(root).not.toBeEmpty();
		await expect(page.getByRole('button', { name: 'Выйти' })).toBeVisible();
		expect(await root.innerHTML()).not.toContain('{{');
	}

	const { uploads } = await (await api.get('/sea/api/uploads')).json();
	expect(uploads.length).toBeGreaterThan(0);
	const id = uploads.find((u) => u.current).id;
	const { samples } = await (await api.get(`/sea/api/uploads/${id}/samples`)).json();
	expect(samples.length).toBeGreaterThan(1);
	const picked = samples.slice(0, 2).map((x) => ({ mark: x.mark, include: true }));
	const patch = await api.patch(`/sea/api/uploads/${id}/samples`, { data: { edits: picked }, headers: { Origin: baseURL } });
	expect(patch.status(), await patch.text()).toBeLessThan(300);
	const single = await api.get(`/sea/api/uploads/${id}/samples/${samples[0].row}/pdf`);
	expect(single.status()).toBe(200);
	expect((await single.body()).subarray(0, 5).toString()).toBe('%PDF-');
	const pdf = await api.get(`/sea/api/uploads/${id}/pdf`);
	expect(pdf.status()).toBe(200);
	expect(pdf.headers()['content-type']).toContain('application/pdf');
	expect((await pdf.body()).subarray(0, 5).toString()).toBe('%PDF-');
	const zip = await api.get(`/sea/api/uploads/${id}/zip`);
	expect(zip.status()).toBe(200);
	expect(zip.headers()['content-type']).toContain('application/zip');
	expect((await zip.body()).subarray(0, 2).toString()).toBe('PK');

	expect(problems).toEqual([]);
});

test('заголовки: строгая CSP без unsafe', async ({ request }) => {
	const res = await request.get('/sea/login');
	const csp = res.headers()['content-security-policy'];
	expect(csp).toContain("script-src 'self'");
	expect(csp).not.toContain('unsafe-');
});
