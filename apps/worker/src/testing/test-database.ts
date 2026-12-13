import { env } from 'cloudflare:workers';
import { runInDurableObject } from 'cloudflare:test';
import { drizzle } from 'drizzle-orm/durable-sqlite';
import type { Database } from '../agent/database';
import * as schema from '../agent/schema';

/** Drizzle を通さずに生の SQL を流すための同期 API。 */
type RawSql = {
	exec<T = Record<string, unknown>>(query: string, ...bindings: unknown[]): { toArray(): T[] };
};

export type TestDatabase = Database & RawSql;

/**
 * Store の Durable Object を開き、その SQLite をテストへ渡す。
 *
 * コールバックは Store と同じ isolate で実行されるので、同期の SQL API をそのまま使える。
 * テストごとに名前を変えた Durable Object を作るので、保存内容はテスト間で共有されない。
 */
export async function withTestDatabase<T>(callback: (db: TestDatabase) => T | Promise<T>): Promise<T> {
	const id = env.STORE.idFromName(`store:${testStoreName()}`);
	return runInDurableObject(env.STORE.get(id), (_instance, state) =>
		callback(
			Object.assign(drizzle(state.storage, { schema }), {
				exec: state.storage.sql.exec.bind(state.storage.sql) as RawSql['exec'],
			}),
		),
	);
}

function testStoreName(): string {
	testStoreNameSequence += 1;
	return `${Date.now()}${String(testStoreNameSequence).padStart(4, '0')}`;
}

let testStoreNameSequence = 0;
