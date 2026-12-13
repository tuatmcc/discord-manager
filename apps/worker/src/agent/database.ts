import { drizzle, type DrizzleSqliteDODatabase } from 'drizzle-orm/durable-sqlite';
import { migrate } from 'drizzle-orm/durable-sqlite/migrator';
import migrations from '../../drizzle/migrations';
import * as schema from './schema';

export type Database = DrizzleSqliteDODatabase<typeof schema>;

export function createDatabase(storage: DurableObjectStorage): Database {
	return drizzle(storage, { schema });
}

export async function migrateDatabase(storage: DurableObjectStorage): Promise<void> {
	await migrate(createDatabase(storage), migrations);
}
