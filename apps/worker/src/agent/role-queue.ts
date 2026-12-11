import type { RoleJobView, RoleOp, RoleQueueState } from '../domain/role-job';
import type { SqlDatabase } from './sql';
import { newId } from '../lib/id';

/**
 * Discord のロール変更はギルド単位のレート制限があり、まとめて投げると 429 になる。
 */

export type RoleJob = {
	id: string;
	discordId: string;
	roleId: string;
	op: RoleOp;
	attempts: number;
};

export const ROLE_QUEUE_SPACING_MS = 1200;
export const ROLE_QUEUE_MAX_ATTEMPTS = 4;
export const ROLE_QUEUE_BACKOFF_MS = 30_000;
export const ROLE_QUEUE_MAX_DELAY_MS = 5 * 60 * 1000;

type JobRow = {
	id: string;
	discord_id: string;
	role_id: string;
	op: string;
	attempts: number;
};

function toJob(row: JobRow): RoleJob {
	return { id: row.id, discordId: row.discord_id, roleId: row.role_id, op: row.op as RoleOp, attempts: row.attempts };
}

type JobViewRow = {
	id: string;
	discord_id: string;
	display_name: string | null;
	role_id: string;
	op: string;
	state: string;
	attempts: number;
	not_before: number;
	last_error: string | null;
	updated_at: number;
};

function toJobView(row: JobViewRow): RoleJobView {
	return {
		id: row.id,
		discordId: row.discord_id,
		displayName: row.display_name,
		roleId: row.role_id,
		op: row.op as RoleOp,
		state: row.state as RoleQueueState,
		attempts: row.attempts,
		notBefore: row.not_before,
		lastError: row.last_error,
		updatedAt: row.updated_at,
	};
}

export function enqueueRoleOp(
	db: SqlDatabase,
	input: { discordId: string; roleId: string; op: RoleOp },
	now: number = Date.now(),
): boolean {
	const existing = db
		.exec<{ id: string }>(
			`SELECT id FROM role_jobs WHERE discord_id = ? AND role_id = ? AND op = ? AND state = 'queued'`,
			input.discordId,
			input.roleId,
			input.op,
		)
		.toArray()[0];
	if (existing) return false;

	db.exec(
		`INSERT INTO role_jobs (id, discord_id, role_id, op, state, attempts, not_before, last_error, created_at, updated_at)
		 VALUES (?, ?, ?, ?, 'queued', 0, ?, NULL, ?, ?)`,
		newId('rj'),
		input.discordId,
		input.roleId,
		input.op,
		now,
		now,
		now,
	);
	return true;
}

export function queueRoleDiff(
	db: SqlDatabase,
	params: { discordId: string; missing: readonly string[]; unexpected: readonly string[] },
	now: number = Date.now(),
): number {
	let queued = 0;
	for (const roleId of params.missing) {
		if (enqueueRoleOp(db, { discordId: params.discordId, roleId, op: 'add' }, now)) queued += 1;
	}
	for (const roleId of params.unexpected) {
		if (enqueueRoleOp(db, { discordId: params.discordId, roleId, op: 'remove' }, now)) queued += 1;
	}
	return queued;
}

export function claimDueJob(db: SqlDatabase, now: number = Date.now()): RoleJob | null {
	const row = db
		.exec<JobRow>(
			`SELECT id, discord_id, role_id, op, attempts FROM role_jobs
			 WHERE state = 'queued' AND not_before <= ?
			 ORDER BY not_before, created_at LIMIT 1`,
			now,
		)
		.toArray()[0];
	return row ? toJob(row) : null;
}

export function markDone(db: SqlDatabase, id: string, now: number = Date.now()): void {
	db.exec(`UPDATE role_jobs SET state = 'done', updated_at = ? WHERE id = ?`, now, id);
}

export function markRetry(db: SqlDatabase, id: string, error: string, now: number = Date.now()): void {
	db.exec(
		`UPDATE role_jobs
		 SET attempts = attempts + 1,
		     last_error = ?,
		     not_before = ?,
		     state = CASE WHEN attempts + 1 >= ? THEN 'failed' ELSE 'queued' END,
		     updated_at = ?
		 WHERE id = ?`,
		error.slice(0, 300),
		now + ROLE_QUEUE_BACKOFF_MS,
		ROLE_QUEUE_MAX_ATTEMPTS,
		now,
		id,
	);
}

export function markFailed(db: SqlDatabase, id: string, error: string, now: number = Date.now()): void {
	db.exec(`UPDATE role_jobs SET state = 'failed', last_error = ?, updated_at = ? WHERE id = ?`, error.slice(0, 300), now, id);
}

export function queueCounts(db: SqlDatabase): { queued: number; done: number; failed: number } {
	const rows = db.exec<{ state: string; count: number }>('SELECT state, COUNT(*) AS count FROM role_jobs GROUP BY state').toArray();
	const counts = { queued: 0, done: 0, failed: 0 };
	for (const row of rows) {
		if (row.state === 'queued') counts.queued = row.count;
		if (row.state === 'done') counts.done = row.count;
		if (row.state === 'failed') counts.failed = row.count;
	}
	return counts;
}

export function listRoleJobs(db: SqlDatabase, filter: { states?: RoleQueueState[]; limit: number }): RoleJobView[] {
	const states = filter.states ?? [];
	const where = states.length > 0 ? `WHERE role_jobs.state IN (${states.map(() => '?').join(', ')})` : '';
	return db
		.exec<JobViewRow>(
			`SELECT role_jobs.id, role_jobs.discord_id, members.display_name, role_jobs.role_id, role_jobs.op,
			        role_jobs.state, role_jobs.attempts, role_jobs.not_before, role_jobs.last_error, role_jobs.updated_at
			 FROM role_jobs
			 LEFT JOIN members ON members.discord_id = role_jobs.discord_id
			 ${where}
			 ORDER BY role_jobs.updated_at DESC
			 LIMIT ?`,
			...states,
			filter.limit,
		)
		.toArray()
		.map(toJobView);
}

export function nextDueDelay(db: SqlDatabase, now: number = Date.now()): number | null {
	const row = db
		.exec<{ not_before: number }>(`SELECT not_before FROM role_jobs WHERE state = 'queued' ORDER BY not_before LIMIT 1`)
		.toArray()[0];
	if (!row) return null;
	return Math.max(0, row.not_before - now);
}

export type RoleResyncJob = {
	discordId: string;
	attempts: number;
};

type ResyncJobRow = {
	discord_id: string;
	attempts: number;
};

export function enqueueResyncJob(db: SqlDatabase, discordId: string, now: number = Date.now()): boolean {
	const existing = db.exec<{ state: string }>('SELECT state FROM role_resync_jobs WHERE discord_id = ?', discordId).toArray()[0];
	if (!existing) {
		db.exec(
			`INSERT INTO role_resync_jobs (discord_id, state, attempts, not_before, last_error, created_at, updated_at)
			 VALUES (?, 'queued', 0, ?, NULL, ?, ?)`,
			discordId,
			now,
			now,
			now,
		);
		return true;
	}
	if (existing.state === 'queued') return false;
	db.exec(
		`UPDATE role_resync_jobs
		 SET state = 'queued', attempts = 0, not_before = ?, last_error = NULL, updated_at = ?
		 WHERE discord_id = ?`,
		now,
		now,
		discordId,
	);
	return true;
}

export function claimDueResync(db: SqlDatabase, now: number = Date.now()): RoleResyncJob | null {
	const row = db
		.exec<ResyncJobRow>(
			`SELECT discord_id, attempts FROM role_resync_jobs
			 WHERE state = 'queued' AND not_before <= ?
			 ORDER BY not_before, created_at LIMIT 1`,
			now,
		)
		.toArray()[0];
	return row ? { discordId: row.discord_id, attempts: row.attempts } : null;
}

export function markResyncDone(db: SqlDatabase, discordId: string, now: number = Date.now()): void {
	db.exec(`UPDATE role_resync_jobs SET state = 'done', updated_at = ? WHERE discord_id = ?`, now, discordId);
}

export function markResyncRetry(db: SqlDatabase, discordId: string, error: string, now: number = Date.now()): void {
	db.exec(
		`UPDATE role_resync_jobs
		 SET attempts = attempts + 1,
		     last_error = ?,
		     not_before = ?,
		     state = CASE WHEN attempts + 1 >= ? THEN 'failed' ELSE 'queued' END,
		     updated_at = ?
		 WHERE discord_id = ?`,
		error.slice(0, 300),
		now + ROLE_QUEUE_BACKOFF_MS,
		ROLE_QUEUE_MAX_ATTEMPTS,
		now,
		discordId,
	);
}

export function resyncCounts(db: SqlDatabase): { queued: number; done: number; failed: number } {
	const rows = db.exec<{ state: string; count: number }>('SELECT state, COUNT(*) AS count FROM role_resync_jobs GROUP BY state').toArray();
	const counts = { queued: 0, done: 0, failed: 0 };
	for (const row of rows) {
		if (row.state === 'queued') counts.queued = row.count;
		if (row.state === 'done') counts.done = row.count;
		if (row.state === 'failed') counts.failed = row.count;
	}
	return counts;
}

export function nextResyncDueDelay(db: SqlDatabase, now: number = Date.now()): number | null {
	const row = db
		.exec<{ not_before: number }>(`SELECT not_before FROM role_resync_jobs WHERE state = 'queued' ORDER BY not_before LIMIT 1`)
		.toArray()[0];
	if (!row) return null;
	return Math.max(0, row.not_before - now);
}

export type RoleQueueRest = {
	addMemberRole(guildId: string, userId: string, roleId: string): Promise<void>;
	removeMemberRole(guildId: string, userId: string, roleId: string): Promise<void>;
};

export type RoleQueueTickResult = {
	processed: { id: string; op: RoleOp; discordId: string; roleId: string; ok: boolean; error?: string }[];
	/** 次に alarm をセットするまでの ms。null ならもう積まれていない。 */
	nextDelayMs: number | null;
};

/** Discord がロール変更を拒否したときに、管理者が直すべき設定。 */
const PERMISSION_HINT = 'Bot のロールを対象のロールより上に置き、「ロールの管理」権限を付けてから再同期してくれ。';

function failureDetail(status: number | undefined, message: string): string {
	return status === 403 ? `${message}（${PERMISSION_HINT}）` : message;
}

/**
 * 429 は `DiscordRest` 側が retry_after を見て待つ。
 */
export async function runRoleQueueOnce(params: {
	db: SqlDatabase;
	guildId: string;
	rest: RoleQueueRest;
	now?: number;
	spacingMs?: number;
}): Promise<RoleQueueTickResult> {
	const now = params.now ?? Date.now();
	const spacing = params.spacingMs ?? ROLE_QUEUE_SPACING_MS;
	const job = claimDueJob(params.db, now);
	if (!job) return { processed: [], nextDelayMs: nextDueDelay(params.db, now) };

	const processed: RoleQueueTickResult['processed'] = [];
	try {
		if (job.op === 'add') {
			await params.rest.addMemberRole(params.guildId, job.discordId, job.roleId);
		} else {
			await params.rest.removeMemberRole(params.guildId, job.discordId, job.roleId);
		}
		markDone(params.db, job.id, now);
		processed.push({ id: job.id, op: job.op, discordId: job.discordId, roleId: job.roleId, ok: true });
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		const status = (error as { status?: number }).status;
		const detail = failureDetail(status, message);
		if (status === 403 || status === 404) {
			markFailed(params.db, job.id, detail, now);
		} else {
			markRetry(params.db, job.id, detail, now);
		}
		processed.push({ id: job.id, op: job.op, discordId: job.discordId, roleId: job.roleId, ok: false, error: detail });
	}

	const delay = nextDueDelay(params.db, now);
	return {
		processed,
		nextDelayMs: delay === null ? null : Math.min(Math.max(delay, spacing), ROLE_QUEUE_MAX_DELAY_MS),
	};
}
