// «Выйти» на стартовой: выход общий для всех анализов, после него страница показывает «Выберите анализ»
document.getElementById('logout')?.addEventListener('click', async () => {
	await fetch('/sea/api/logout', { method: 'POST' }).catch(() => {});
	location.reload();
});
