// Целостная копия базы для бэкапа: online backup SQLite не ловит половину транзакции,
// даже если приложение в этот момент пишет. Запуск: docker exec plazma node bin/snapshot.js

const path = require('path');
const { DatabaseSync, backup } = require('node:sqlite');

const dataDir = process.env.DATA_DIR || path.join(__dirname, '..', 'data');
const source = new DatabaseSync(path.join(dataDir, 'plazma.db'), { readOnly: true });

backup(source, path.join(dataDir, 'snapshot.db'))
	.then(() => source.close())
	.catch((e) => {
		console.error('snapshot:', e.message);
		process.exit(1);
	});
