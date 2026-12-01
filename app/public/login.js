// Вход на странице /<анализ>/login; адреса относительные, поэтому один файл на все анализы
const form = document.getElementById('login-form');
const error = document.getElementById('login-error');
const submit = document.getElementById('login-submit');
form.addEventListener('submit', async (e) => {
	e.preventDefault();
	error.hidden = true;
	submit.disabled = true;
	try {
		const res = await fetch('api/login', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ user: form.user.value.trim(), password: form.password.value }),
		});
		if (res.ok) return location.replace('./');
		const body = await res.json().catch(() => ({}));
		error.textContent = body.message || 'Не получилось войти, попробуйте ещё раз';
		error.hidden = false;
		form.password.select();
	} catch (err) {
		// после нескольких неверных паролей сервер закрывает вход для адреса на час — со стороны браузера это тоже «нет связи»
		error.textContent = 'Нет связи с сервером. Проверьте интернет и попробуйте снова. Если перед этим несколько раз ввели неверный пароль, вход закрыт на час — попробуйте позже';
		error.hidden = false;
	} finally {
		submit.disabled = false;
	}
});
