import { env } from 'cloudflare:workers';
import { runInDurableObject } from 'cloudflare:test';
import { drizzle } from 'drizzle-orm/durable-sqlite';
import type { Database } from '../agent/database';
import * as schema from '../agent/schema';
import type { SqlDatabase } from '../agent/legacy-migrations';

/** テストでは Drizzle のクエリと、移行の検証に使う生の SQL の両方を扱う。 */
export type TestDatabase = Database & SqlDatabase;

/**
 * GuildAgent の Durable Object を開き、その SQLite をテストへ渡す。
 *
 * コールバックは GuildAgent と同じ isolate で実行されるので、同期の SQL API をそのまま使える。
 * テストごとに名前を変えた Durable Object を作るので、保存内容はテスト間で共有されない。
 */
export async function withTestDatabase<T>(callback: (db: TestDatabase) => T | Promise<T>): Promise<T> {
	const id = env.GUILD_AGENT.idFromName(`guild:${testGuildId()}`);
	return runInDurableObject(env.GUILD_AGENT.get(id), (_instance, state) =>
		callback(
			Object.assign(drizzle(state.storage, { schema }), {
				exec: state.storage.sql.exec.bind(state.storage.sql) as SqlDatabase['exec'],
				transactionSync: state.storage.transactionSync.bind(state.storage),
			}),
		),
	);
}

function testGuildId(): string {
	testGuildIdSequence += 1;
	return `${Date.now()}${String(testGuildIdSequence).padStart(4, '0')}`;
}

let testGuildIdSequence = 0;

/**
 * GuildAgent のマイグレーションが済んだ SQLite から、登録情報のテーブルだけを消した状態で開く。
 * 古いスキーマからの移行を再現するテスト用。
 */
export async function withEmptyDatabase<T>(callback: (db: TestDatabase) => T | Promise<T>): Promise<T> {
	return withTestDatabase((db) => {
		const tables = db
			.exec<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%'")
			.toArray();
		for (const table of tables) db.exec(`DROP TABLE "${table.name}"`);
		return callback(db);
	});
}
