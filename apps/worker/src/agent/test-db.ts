import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import type { SqlDatabase } from './sql';

/**
 * テスト用の SqlDatabase。Durable Object の SQLite の代わりに node:sqlite を使う。
 *
 * 本番コードからは import しない（テストだけが使う）。
 */
export function testDatabase(): SqlDatabase & { close(): void } {
	const db = new DatabaseSync(':memory:');

	return {
		exec<T = Record<string, unknown>>(query: string, ...bindings: unknown[]) {
			const statement = db.prepare(query);
			if (/^\s*(select|with|pragma)/i.test(query)) {
				return { toArray: () => statement.all(...(bindings as SQLInputValue[])) as T[] };
			}
			statement.run(...(bindings as SQLInputValue[]));
			return { toArray: () => [] as T[] };
		},
		close() {
			db.close();
		},
	};
}
