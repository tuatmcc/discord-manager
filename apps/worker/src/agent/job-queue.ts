import { and, count, eq, lte, sql } from 'drizzle-orm';
import type { SQLiteColumn } from 'drizzle-orm/sqlite-core';
import { roleJobs, roleResyncJobs } from './schema';
import type { Database } from './database';

/** 再試行の上限と間隔。キューごとのテーブルは同じ方針で進める。 */
export const JOB_QUEUE_MAX_ATTEMPTS = 4;
export const JOB_QUEUE_BACKOFF_MS = 30_000;

/** `state` / `attempts` / `not_before` / `last_error` / `created_at` / `updated_at` を持つジョブテーブル。 */
export type JobQueueTable = typeof roleJobs | typeof roleResyncJobs;

export type JobQueueCounts = { queued: number; done: number; failed: number };

export function claimNextDue<T extends JobQueueTable>(db: Database, table: T, now: number = Date.now()): T['$inferSelect'] | undefined {
	return db
		.select()
		.from(table)
		.where(and(eq(table.state, 'queued'), lte(table.notBefore, now)))
		.orderBy(table.notBefore, table.createdAt)
		.limit(1)
		.get() as T['$inferSelect'] | undefined;
}

export function markDone(db: Database, table: JobQueueTable, key: SQLiteColumn, keyValue: string, now: number = Date.now()): void {
	db.update(table).set({ state: 'done', updatedAt: now }).where(eq(key, keyValue)).run();
}

export function markRetry(
	db: Database,
	table: JobQueueTable,
	key: SQLiteColumn,
	keyValue: string,
	error: string,
	now: number = Date.now(),
): void {
	db.update(table)
		.set({
			attempts: sql`${table.attempts} + 1`,
			lastError: error.slice(0, 300),
			notBefore: now + JOB_QUEUE_BACKOFF_MS,
			state: sql`CASE WHEN ${table.attempts} + 1 >= ${JOB_QUEUE_MAX_ATTEMPTS} THEN 'failed' ELSE 'queued' END`,
			updatedAt: now,
		})
		.where(eq(key, keyValue))
		.run();
}

export function markFailed(
	db: Database,
	table: JobQueueTable,
	key: SQLiteColumn,
	keyValue: string,
	error: string,
	now: number = Date.now(),
): void {
	db.update(table)
		.set({ state: 'failed', lastError: error.slice(0, 300), updatedAt: now })
		.where(eq(key, keyValue))
		.run();
}

export function countByState(db: Database, table: JobQueueTable): JobQueueCounts {
	const rows = db.select({ state: table.state, count: count() }).from(table).groupBy(table.state).all();
	const counts: JobQueueCounts = { queued: 0, done: 0, failed: 0 };
	for (const row of rows) {
		if (row.state === 'queued') counts.queued = row.count;
		if (row.state === 'done') counts.done = row.count;
		if (row.state === 'failed') counts.failed = row.count;
	}
	return counts;
}

export function nextDueDelay(db: Database, table: JobQueueTable, now: number = Date.now()): number | null {
	const row = db
		.select({ notBefore: table.notBefore })
		.from(table)
		.where(eq(table.state, 'queued'))
		.orderBy(table.notBefore)
		.limit(1)
		.get();
	if (!row) return null;
	return Math.max(0, row.notBefore - now);
}
