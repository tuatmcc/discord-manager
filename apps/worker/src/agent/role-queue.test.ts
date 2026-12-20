import { describe, expect, it } from 'vitest';
import { upsertMember } from './queries';
import { withTestDatabase } from '../testing/test-database';
import { JOB_QUEUE_BACKOFF_MS, JOB_QUEUE_MAX_ATTEMPTS } from './job-queue';
import {
	ROLE_QUEUE_SPACING_MS,
	claimDueJob,
	claimDueResync,
	enqueueRoleOp,
	enqueueResyncJob,
	listRoleJobs,
	markResyncDone,
	markResyncRetry,
	nextDueDelay,
	nextResyncDueDelay,
	queueCounts,
	queueRoleDiff,
	resyncCounts,
	runRoleQueueOnce,
} from './role-queue';

describe('ロールキュー', () => {
	it('同じ操作は重複して追加せず、逆操作の queued は置き換える', () =>
		withTestDatabase((db) => {
			expect(enqueueRoleOp(db, { discordId: 'u1', roleId: 'r1', op: 'add' })).toBe(true);
			expect(enqueueRoleOp(db, { discordId: 'u1', roleId: 'r1', op: 'add' })).toBe(false);
			expect(enqueueRoleOp(db, { discordId: 'u1', roleId: 'r1', op: 'remove' })).toBe(true);
			expect(queueCounts(db).queued).toBe(1);
			const rows = db.exec<{ role_id: string; op: string }>('SELECT role_id, op FROM role_jobs').toArray();
			expect(rows).toEqual([{ role_id: 'r1', op: 'remove' }]);

			// 別のメンバー・ロールの操作は消さない
			expect(enqueueRoleOp(db, { discordId: 'u2', roleId: 'r1', op: 'add' })).toBe(true);
			expect(enqueueRoleOp(db, { discordId: 'u1', roleId: 'r2', op: 'add' })).toBe(true);
			expect(queueCounts(db).queued).toBe(3);
		}));

	it('実行済みの操作は逆操作で消さない', () =>
		withTestDatabase(async (db) => {
			enqueueRoleOp(db, { discordId: 'u1', roleId: 'r1', op: 'add' });
			await runRoleQueueOnce({
				db,
				rest: {
					async addMemberRole() {},
					async removeMemberRole() {},
				},
			});
			expect(enqueueRoleOp(db, { discordId: 'u1', roleId: 'r1', op: 'remove' })).toBe(true);
			const rows = db.exec<{ op: string; state: string }>('SELECT op, state FROM role_jobs ORDER BY state').toArray();
			expect(rows).toEqual([
				{ op: 'add', state: 'done' },
				{ op: 'remove', state: 'queued' },
			]);
		}));

	it('差分を add / remove に振り分ける', () =>
		withTestDatabase((db) => {
			const queued = queueRoleDiff(db, { discordId: 'u1', missing: ['r3'], unexpected: ['r2'] });
			expect(queued).toBe(2);
			const rows = db.exec<{ role_id: string; op: string }>('SELECT role_id, op FROM role_jobs ORDER BY op').toArray();
			expect(rows).toEqual([
				{ role_id: 'r3', op: 'add' },
				{ role_id: 'r2', op: 'remove' },
			]);
		}));

	it('1ティックにつき1件だけ処理し、次の間隔を返す', () =>
		withTestDatabase(async (db) => {
			queueRoleDiff(db, { discordId: 'u1', missing: ['r3'], unexpected: ['r2'] });
			const calls: string[] = [];
			const rest = {
				async addMemberRole(userId: string, roleId: string) {
					calls.push(`add ${userId} ${roleId}`);
				},
				async removeMemberRole(userId: string, roleId: string) {
					calls.push(`remove ${userId} ${roleId}`);
				},
			};

			const first = await runRoleQueueOnce({ db, rest });
			expect(first.processed).toHaveLength(1);
			expect(first.nextDelayMs).toBe(ROLE_QUEUE_SPACING_MS);

			const second = await runRoleQueueOnce({ db, rest });
			expect(second.processed).toHaveLength(1);
			expect(second.nextDelayMs).toBeNull();

			expect(calls).toHaveLength(2);
			expect(await runRoleQueueOnce({ db, rest })).toEqual({ processed: [], nextDelayMs: null });
			expect(queueCounts(db)).toEqual({ queued: 0, done: 2, failed: 0 });
		}));

	it('404 は再試行せず失敗にする（退出済み・ロール削除）', () =>
		withTestDatabase(async (db) => {
			enqueueRoleOp(db, { discordId: 'gone', roleId: 'r3', op: 'add' });
			const result = await runRoleQueueOnce({
				db,
				rest: {
					async addMemberRole() {
						throw Object.assign(new Error('discord api 404'), { status: 404 });
					},
					async removeMemberRole() {},
				},
			});
			expect(result.processed[0]?.ok).toBe(false);
			expect(queueCounts(db)).toEqual({ queued: 0, done: 0, failed: 1 });
		}));

	it('403 は再試行せず、権限とロール位置の確認を促して失敗にする', () =>
		withTestDatabase(async (db) => {
			enqueueRoleOp(db, { discordId: 'u1', roleId: 'r3', op: 'add' });
			const result = await runRoleQueueOnce({
				db,
				rest: {
					async addMemberRole() {
						throw Object.assign(new Error('discord api 403 Missing Permissions'), { status: 403 });
					},
					async removeMemberRole() {},
				},
			});

			expect(result.processed[0]?.ok).toBe(false);
			expect(result.processed[0]?.error).toContain('ロールの管理');
			expect(queueCounts(db)).toEqual({ queued: 0, done: 0, failed: 1 });
			const row = db.exec<{ last_error: string }>('SELECT last_error FROM role_jobs').toArray()[0];
			expect(row?.last_error).toContain('403');
			expect(row?.last_error).toContain('ロールの管理');
		}));

	it('一時的な失敗はバックオフして再試行し、上限で失敗にする', () =>
		withTestDatabase(async (db) => {
			enqueueRoleOp(db, { discordId: 'u1', roleId: 'r3', op: 'add' }, 0);
			const rest = {
				async addMemberRole() {
					throw Object.assign(new Error('discord api 500'), { status: 500 });
				},
				async removeMemberRole() {},
			};

			for (let attempt = 1; attempt <= JOB_QUEUE_MAX_ATTEMPTS; attempt += 1) {
				const at = attempt * (JOB_QUEUE_BACKOFF_MS + 1);
				await runRoleQueueOnce({ db, rest, now: at });
			}

			expect(queueCounts(db)).toEqual({ queued: 0, done: 0, failed: 1 });
			const row = db.exec<{ attempts: number; last_error: string }>('SELECT attempts, last_error FROM role_jobs').toArray()[0];
			expect(row?.attempts).toBe(JOB_QUEUE_MAX_ATTEMPTS);
			expect(row?.last_error).toContain('500');
		}));

	it('次の due 時刻を返す（未来なら待つ）', () =>
		withTestDatabase((db) => {
			enqueueRoleOp(db, { discordId: 'u1', roleId: 'r1', op: 'add' }, 1_000);
			expect(nextDueDelay(db, 500)).toBe(500);
			expect(nextDueDelay(db, 1_000)).toBe(0);
			expect(claimDueJob(db, 999)).toBeNull();
			expect(claimDueJob(db, 1_000)?.roleId).toBe('r1');
		}));

	it('listRoleJobs は新しい順に返し、members を LEFT JOIN する', () =>
		withTestDatabase((db) => {
			upsertMember(db, { discordId: 'u1', displayName: 'Aki', status: 'active', grade: 2 }, 0);
			enqueueRoleOp(db, { discordId: 'u1', roleId: 'r1', op: 'add' }, 1_000);
			enqueueRoleOp(db, { discordId: 'u2', roleId: 'r2', op: 'remove' }, 2_000);
			db.exec(`UPDATE role_jobs SET updated_at = 1_000 WHERE discord_id = 'u1'`);
			db.exec(`UPDATE role_jobs SET updated_at = 2_000, state = 'failed', attempts = 3, last_error = 'boom' WHERE discord_id = 'u2'`);

			const jobs = listRoleJobs(db, { limit: 10 });
			expect(jobs.map((job) => job.discordId)).toEqual(['u2', 'u1']);
			expect(jobs[0]).toEqual({
				id: expect.any(String),
				discordId: 'u2',
				displayName: null,
				roleId: 'r2',
				op: 'remove',
				state: 'failed',
				attempts: 3,
				notBefore: 2_000,
				lastError: 'boom',
				updatedAt: 2_000,
			});
			expect(jobs[1]).toMatchObject({ discordId: 'u1', displayName: 'Aki', notBefore: 1_000, lastError: null });
		}));

	it('listRoleJobs は states と limit で絞る', () =>
		withTestDatabase((db) => {
			for (const [discordId, at] of [
				['u1', 1_000],
				['u2', 2_000],
				['u3', 3_000],
			] as const) {
				enqueueRoleOp(db, { discordId, roleId: 'r1', op: 'add' }, at);
			}
			db.exec(`UPDATE role_jobs SET state = 'failed' WHERE discord_id = 'u1'`);

			expect(listRoleJobs(db, { limit: 1 }).map((job) => job.discordId)).toEqual(['u3']);
			expect(listRoleJobs(db, { states: ['failed'], limit: 10 }).map((job) => job.discordId)).toEqual(['u1']);
			expect(listRoleJobs(db, { states: [], limit: 2 }).map((job) => job.discordId)).toEqual(['u3', 'u2']);
			expect(listRoleJobs(db, { discordId: 'u2', limit: 10 }).map((job) => job.discordId)).toEqual(['u2']);
		}));

	it('再同期は同じ人を重複して追加せず、終わった人は再び追加できる', () =>
		withTestDatabase((db) => {
			expect(enqueueResyncJob(db, 'u1', 1_000)).toBe(true);
			expect(enqueueResyncJob(db, 'u1', 2_000)).toBe(false);
			expect(resyncCounts(db).queued).toBe(1);

			markResyncDone(db, 'u1', 3_000);
			expect(resyncCounts(db).queued).toBe(0);
			expect(enqueueResyncJob(db, 'u1', 4_000)).toBe(true);
			expect(claimDueResync(db, 4_000)).toEqual({ discordId: 'u1', attempts: 0 });
		}));

	it('再同期は due の順に1人ずつ取り出し、失敗はバックオフして上限で failed にする', () =>
		withTestDatabase((db) => {
			enqueueResyncJob(db, 'u1', 1_000);
			enqueueResyncJob(db, 'u2', 2_000);
			expect(claimDueResync(db, 0)).toBeNull();
			expect(claimDueResync(db, 1_500)).toEqual({ discordId: 'u1', attempts: 0 });

			markResyncRetry(db, 'u1', 'boom', 1_500);
			expect(claimDueResync(db, 1_500)).toBeNull();
			expect(claimDueResync(db, 2_000)).toEqual({ discordId: 'u2', attempts: 0 });
			markResyncDone(db, 'u2', 2_000);
			expect(nextResyncDueDelay(db, 2_000)).toBe(1_500 + JOB_QUEUE_BACKOFF_MS - 2_000);

			for (let attempt = 1; attempt < JOB_QUEUE_MAX_ATTEMPTS; attempt += 1) {
				markResyncRetry(db, 'u1', 'boom', 10_000 + attempt);
			}
			const row = db
				.exec<{ state: string; attempts: number }>('SELECT state, attempts FROM role_resync_jobs WHERE discord_id = ?', 'u1')
				.toArray()[0];
			expect(row).toEqual({ state: 'failed', attempts: JOB_QUEUE_MAX_ATTEMPTS });
			expect(resyncCounts(db).queued).toBe(0);
		}));
});
