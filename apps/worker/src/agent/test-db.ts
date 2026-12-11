import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import type { SqlDatabase } from './sql';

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
		transactionSync<T>(callback: () => T): T {
			db.exec('SAVEPOINT test_transaction');
			try {
				const result = callback();
				db.exec('RELEASE test_transaction');
				return result;
			} catch (error) {
				db.exec('ROLLBACK TO test_transaction; RELEASE test_transaction');
				throw error;
			}
		},
		close() {
			db.close();
		},
	};
}
