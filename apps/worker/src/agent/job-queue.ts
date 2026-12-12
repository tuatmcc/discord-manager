import type { SqlDatabase } from './sql';

/** 再試行の上限と間隔。キューごとのテーブルは同じ方針で進める。 */
export const JOB_QUEUE_MAX_ATTEMPTS = 4;
export const JOB_QUEUE_BACKOFF_MS = 30_000;

/** `state` / `attempts` / `not_before` / `last_error` / `created_at` / `updated_at` を持つジョブテーブル。 */
export type JobQueueTable = {
	readonly name: string;
	readonly keyColumn: string;
};

export type JobQueueCounts = { queued: number; done: number; failed: number };

export function claimNextDue<TRow extends Record<string, unknown>>(
	db: SqlDatabase,
	queue: JobQueueTable,
	columns: string,
	now: number = Date.now(),
): TRow | null {
	const row = db
		.exec<TRow>(
			`SELECT ${columns} FROM ${queue.name}
			 WHERE state = 'queued' AND not_before <= ?
			 ORDER BY not_before, created_at LIMIT 1`,
			now,
		)
		.toArray()[0];
	return row ?? null;
}

export function markDone(db: SqlDatabase, queue: JobQueueTable, key: string, now: number = Date.now()): void {
	db.exec(`UPDATE ${queue.name} SET state = 'done', updated_at = ? WHERE ${queue.keyColumn} = ?`, now, key);
}

export function markRetry(db: SqlDatabase, queue: JobQueueTable, key: string, error: string, now: number = Date.now()): void {
	db.exec(
		`UPDATE ${queue.name}
		 SET attempts = attempts + 1,
		     last_error = ?,
		     not_before = ?,
		     state = CASE WHEN attempts + 1 >= ? THEN 'failed' ELSE 'queued' END,
		     updated_at = ?
		 WHERE ${queue.keyColumn} = ?`,
		error.slice(0, 300),
		now + JOB_QUEUE_BACKOFF_MS,
		JOB_QUEUE_MAX_ATTEMPTS,
		now,
		key,
	);
}

export function markFailed(db: SqlDatabase, queue: JobQueueTable, key: string, error: string, now: number = Date.now()): void {
	db.exec(
		`UPDATE ${queue.name} SET state = 'failed', last_error = ?, updated_at = ? WHERE ${queue.keyColumn} = ?`,
		error.slice(0, 300),
		now,
		key,
	);
}

export function countByState(db: SqlDatabase, queue: JobQueueTable): JobQueueCounts {
	const rows = db.exec<{ state: string; count: number }>(`SELECT state, COUNT(*) AS count FROM ${queue.name} GROUP BY state`).toArray();
	const counts: JobQueueCounts = { queued: 0, done: 0, failed: 0 };
	for (const row of rows) {
		if (row.state === 'queued') counts.queued = row.count;
		if (row.state === 'done') counts.done = row.count;
		if (row.state === 'failed') counts.failed = row.count;
	}
	return counts;
}

export function nextDueDelay(db: SqlDatabase, queue: JobQueueTable, now: number = Date.now()): number | null {
	const row = db
		.exec<{ not_before: number }>(`SELECT not_before FROM ${queue.name} WHERE state = 'queued' ORDER BY not_before LIMIT 1`)
		.toArray()[0];
	if (!row) return null;
	return Math.max(0, row.not_before - now);
}
