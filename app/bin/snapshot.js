// Целостная копия базы для бэкапа: online backup SQLite не ловит половину транзакции,
// даже если приложение в этот момент пишет. Запуск: docker exec plazma node bin/snapshot.js
// Копия пишется в snapshot.db.tmp и получает имя snapshot.db только после удачного backup(),
// так что недописанный снимок под рабочим именем не остаётся.

const fs = require('fs');
const path = require('path');
const { DatabaseSync, backup } = require('node:sqlite');

// timeout у docker exec на хосте (300 с) убивает только клиент, процесс в контейнере жил бы дальше,
// поэтому снимок ограничивает себя сам
const TIME_LIMIT_MS = 240_000;

const dataDir = process.env.DATA_DIR || path.join(__dirname, '..', 'data');
const target = path.join(dataDir, 'snapshot.db');
const tmp = `${target}.tmp`;

function fail(e) {
	// при SQLITE_BUSY node:sqlite отдаёт из backup() ошибку с текстом «not an error»
	const reason = e.message === 'not an error' ? 'database busy longer than busy_timeout?' : e.message;
	console.error('snapshot:', reason);
	fs.rmSync(tmp, { force: true });
	process.exit(1);
}

const timer = setTimeout(() => fail(new Error(`not finished in ${TIME_LIMIT_MS / 1000}s`)), TIME_LIMIT_MS);

async function main() {
	fs.rmSync(tmp, { force: true });
	const source = new DatabaseSync(path.join(dataDir, 'plazma.db'), { readOnly: true });
	try {
		// приложение держит блокировку записи недолго: ждём её, а не падаем сразу с SQLITE_BUSY
		source.exec('PRAGMA busy_timeout = 5000');
		await backup(source, tmp);
	} finally {
		source.close();
	}
	fs.renameSync(tmp, target);
}

main().then(() => clearTimeout(timer), fail);
