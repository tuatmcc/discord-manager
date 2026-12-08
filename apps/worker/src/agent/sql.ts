import { MIGRATIONS } from './schema';

/**
 * Durable Object の `ctx.storage.sql` のうち、この台帳が使う範囲だけを表す型。
 * テストでは node:sqlite のアダプタを差し込む。
 */
export type SqlDatabase = {
	exec<T = Record<string, unknown>>(query: string, ...bindings: unknown[]): { toArray(): T[] };
};

export const SCHEMA_VERSION_KEY = 'schema_version';

/** 未適用のマイグレーションを順に流す。適用後のバージョンを返す。 */
export function migrate(db: SqlDatabase): number {
	db.exec('CREATE TABLE IF NOT EXISTS schema_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)');

	const current = Number(
		db.exec<{ value: string }>('SELECT value FROM schema_meta WHERE key = ?', SCHEMA_VERSION_KEY).toArray()[0]?.value ?? 0,
	);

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
