import { MIGRATIONS } from './schema';

/**
 * Durable Object の SQLite に対するクエリと同期トランザクション。
 * テストでは node:sqlite のアダプタを差し込む。
 */
export type SqlDatabase = {
	exec<T = Record<string, unknown>>(query: string, ...bindings: unknown[]): { toArray(): T[] };
	transactionSync<T>(callback: () => T): T;
};

export const SCHEMA_VERSION_KEY = 'schema_version';

/** 未適用のマイグレーションを順に流す。適用後のバージョンを返す。 */
export function migrate(db: SqlDatabase): number {
	return db.transactionSync(() => applyMigrations(db));
}

function applyMigrations(db: SqlDatabase): number {
	db.exec('CREATE TABLE IF NOT EXISTS schema_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)');

	const current = currentSchemaVersion(db);

	let version = current;
	for (const migration of MIGRATIONS) {
		if (migration.version <= version) continue;
		for (const statement of migration.statements) {
			db.exec(statement);
		}
		version = migration.version;
	}

	if (version !== current) {
		db.exec(
			`INSERT INTO schema_meta (key, value) VALUES (?, ?)
			 ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
			SCHEMA_VERSION_KEY,
			String(version),
		);
	}

	return version;
}

export function currentSchemaVersion(db: SqlDatabase): number {
	const row = db.exec<{ value: string }>('SELECT value FROM schema_meta WHERE key = ?', SCHEMA_VERSION_KEY).toArray()[0];
	return Number(row?.value ?? 0);
}
