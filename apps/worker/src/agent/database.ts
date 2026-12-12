import { sql } from 'drizzle-orm';
import { drizzle, type DrizzleSqliteDODatabase } from 'drizzle-orm/durable-sqlite';
import { migrate as migrateDrizzle } from 'drizzle-orm/durable-sqlite/migrator';
import migrations from '../../drizzle/migrations';
import { migrate as migrateLegacy, type SqlDatabase } from './legacy-migrations';
import * as schema from './schema';

export type Database = DrizzleSqliteDODatabase<typeof schema>;

export function createDatabase(storage: DurableObjectStorage): Database {
	return drizzle(storage, { schema });
}

export function sqlDatabase(storage: DurableObjectStorage): SqlDatabase {
	return {
		exec: storage.sql.exec.bind(storage.sql) as SqlDatabase['exec'],
		transactionSync: storage.transactionSync.bind(storage),
	};
}

/** 既存の `schema_meta` 管理のマイグレーションと Drizzle の移行を橋渡しする。 */
export async function migrateDatabase(storage: DurableObjectStorage): Promise<void> {
	const db = createDatabase(storage);
	migrateLegacy(sqlDatabase(storage));
	await markBaselineApplied(db);
	await migrateDrizzle(db, migrations);
}

const EMPTY_MIGRATIONS = { journal: { entries: [] }, migrations: {} };

/**
 * 旧マイグレーションで作ったスキーマは Drizzle の baseline と同じなので、
 * baseline を実行せず適用済みとして記録し、それ以降の移行だけを流す。
 */
async function markBaselineApplied(db: Database): Promise<void> {
	const baseline = migrations.journal.entries[0];
	if (!baseline) return;

	await migrateDrizzle(db, EMPTY_MIGRATIONS);
	const applied = db.values(sql`SELECT id FROM __drizzle_migrations LIMIT 1`).length > 0;
	if (applied) return;
	db.run(sql`INSERT INTO __drizzle_migrations (hash, created_at) VALUES ('legacy', ${baseline.when})`);
}
