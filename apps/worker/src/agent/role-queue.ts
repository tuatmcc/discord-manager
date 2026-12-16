import { and, desc, eq, inArray } from 'drizzle-orm';
import type { RoleJobView, RoleOp, RoleQueueState } from '../domain/role-job';
import type { Database } from './database';
import { newId } from '../lib/id';
import { members, roleJobs, roleResyncJobs } from './schema';
import {
	claimNextDue,
	countByState,
	markDone as markJobDone,
	markFailed as markJobFailed,
	markRetry as markJobRetry,
	nextDueDelay as nextJobDueDelay,
	type JobQueueCounts,
} from './job-queue';

/**
 * Discord のロール変更はサーバー単位のレート制限があり、まとめて投げると 429 になる。
 */

export type RoleJob = {
	id: string;
	discordId: string;
	roleId: string;
	op: RoleOp;
	attempts: number;
};

export const ROLE_QUEUE_SPACING_MS = 1200;
export const ROLE_QUEUE_MAX_DELAY_MS = 5 * 60 * 1000;

export function enqueueRoleOp(db: Database, input: { discordId: string; roleId: string; op: RoleOp }, now: number = Date.now()): boolean {
	const existing = db
		.select({ id: roleJobs.id })
		.from(roleJobs)
		.where(
			and(
				eq(roleJobs.discordId, input.discordId),
				eq(roleJobs.roleId, input.roleId),
				eq(roleJobs.op, input.op),
				eq(roleJobs.state, 'queued'),
			),
		)
		.get();
	if (existing) return false;

	db.insert(roleJobs)
		.values({
			id: newId('rj'),
			discordId: input.discordId,
			roleId: input.roleId,
			op: input.op,
			notBefore: now,
			createdAt: now,
			updatedAt: now,
		})
		.run();
	return true;
}

export function queueRoleDiff(
	db: Database,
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

export function claimDueJob(db: Database, now: number = Date.now()): RoleJob | null {
	const row = claimNextDue(db, roleJobs, now);
	return row ? { id: row.id, discordId: row.discordId, roleId: row.roleId, op: row.op, attempts: row.attempts } : null;
}

export function queueCounts(db: Database): JobQueueCounts {
	return countByState(db, roleJobs);
}

export function listRoleJobs(db: Database, filter: { states?: RoleQueueState[]; limit: number }): RoleJobView[] {
	const states = filter.states ?? [];
	const condition = states.length > 0 ? inArray(roleJobs.state, states) : undefined;
	return db
		.select({
			id: roleJobs.id,
			discordId: roleJobs.discordId,
			displayName: members.displayName,
			roleId: roleJobs.roleId,
			op: roleJobs.op,
			state: roleJobs.state,
			attempts: roleJobs.attempts,
			notBefore: roleJobs.notBefore,
			lastError: roleJobs.lastError,
			updatedAt: roleJobs.updatedAt,
		})
		.from(roleJobs)
		.leftJoin(members, eq(members.discordId, roleJobs.discordId))
		.where(condition)
		.orderBy(desc(roleJobs.updatedAt))
		.limit(filter.limit)
		.all();
}

export function nextDueDelay(db: Database, now: number = Date.now()): number | null {
	return nextJobDueDelay(db, roleJobs, now);
}

export type RoleResyncJob = {
	discordId: string;
	attempts: number;
};

export function enqueueResyncJob(db: Database, discordId: string, now: number = Date.now()): boolean {
	const existing = db.select({ state: roleResyncJobs.state }).from(roleResyncJobs).where(eq(roleResyncJobs.discordId, discordId)).get();
	if (!existing) {
		db.insert(roleResyncJobs).values({ discordId, notBefore: now, createdAt: now, updatedAt: now }).run();
		return true;
	}
	if (existing.state === 'queued') return false;
	db.update(roleResyncJobs)
		.set({ state: 'queued', attempts: 0, notBefore: now, lastError: null, updatedAt: now })
		.where(eq(roleResyncJobs.discordId, discordId))
		.run();
	return true;
}

export function claimDueResync(db: Database, now: number = Date.now()): RoleResyncJob | null {
	const row = claimNextDue(db, roleResyncJobs, now);
	return row ? { discordId: row.discordId, attempts: row.attempts } : null;
}

export function markResyncDone(db: Database, discordId: string, now: number = Date.now()): void {
	markJobDone(db, roleResyncJobs, roleResyncJobs.discordId, discordId, now);
}

export function markResyncRetry(db: Database, discordId: string, error: string, now: number = Date.now()): void {
	markJobRetry(db, roleResyncJobs, roleResyncJobs.discordId, discordId, error, now);
}

export function resyncCounts(db: Database): JobQueueCounts {
	return countByState(db, roleResyncJobs);
}

export function nextResyncDueDelay(db: Database, now: number = Date.now()): number | null {
	return nextJobDueDelay(db, roleResyncJobs, now);
}

export type RoleQueueRest = {
	addMemberRole(userId: string, roleId: string): Promise<void>;
	removeMemberRole(userId: string, roleId: string): Promise<void>;
};

export type RoleQueueTickResult = {
	processed: { id: string; op: RoleOp; discordId: string; roleId: string; ok: boolean; error?: string }[];
	/** 次に alarm をセットするまでの ms。キューが空なら null。 */
	nextDelayMs: number | null;
};

const PERMISSION_HINT = 'Bot のロールを対象のロールより上に置き、「ロールの管理」権限を付けてから再同期してください。';
const NOT_FOUND_HINT =
	'部員がサーバーにいないか、ロールが削除されています。「学年とロールの対応」を確認し、部員一覧の「Discord と同期」で直してください。';

function failureDetail(status: number | undefined, message: string): string {
	if (status === 403) return `${message}（${PERMISSION_HINT}）`;
	if (status === 404) return `${message}（${NOT_FOUND_HINT}）`;
	return message;
}

export function roleFailureDetail(error: unknown): string {
	const message = error instanceof Error ? error.message : String(error);
	const status = (error as { status?: number }).status;
	return failureDetail(status, message);
}

/**
 * 429 は `DiscordRest` 側が retry_after を見て待つ。
 */
export async function runRoleQueueOnce(params: {
	db: Database;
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
			await params.rest.addMemberRole(job.discordId, job.roleId);
		} else {
			await params.rest.removeMemberRole(job.discordId, job.roleId);
		}
		markJobDone(params.db, roleJobs, roleJobs.id, job.id, now);
		processed.push({ id: job.id, op: job.op, discordId: job.discordId, roleId: job.roleId, ok: true });
	} catch (error) {
		const status = (error as { status?: number }).status;
		const detail = roleFailureDetail(error);
		if (status === 403 || status === 404) {
			markJobFailed(params.db, roleJobs, roleJobs.id, job.id, detail, now);
		} else {
			markJobRetry(params.db, roleJobs, roleJobs.id, job.id, detail, now);
		}
		processed.push({ id: job.id, op: job.op, discordId: job.discordId, roleId: job.roleId, ok: false, error: detail });
	}

	const delay = nextDueDelay(params.db, now);
	return {
		processed,
		nextDelayMs: delay === null ? null : Math.min(Math.max(delay, spacing), ROLE_QUEUE_MAX_DELAY_MS),
	};
}
