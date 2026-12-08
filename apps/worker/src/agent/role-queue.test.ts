import { describe, expect, it } from 'vitest';
import { migrate } from './sql';
import { testDatabase } from './test-db';
import {
	ROLE_QUEUE_BACKOFF_MS,
	ROLE_QUEUE_MAX_ATTEMPTS,
	ROLE_QUEUE_SPACING_MS,
	claimDueJob,
	enqueueRoleOp,
	nextDueDelay,
	queueCounts,
	queueRoleDiff,
	runRoleQueueOnce,
} from './role-queue';

function setup() {
	const db = testDatabase();
	migrate(db);
	return db;
}

describe('ロールキュー', () => {
	it('同じ操作は積み増さない', () => {
		const db = setup();
		expect(enqueueRoleOp(db, { discordId: 'u1', roleId: 'r1', op: 'add' })).toBe(true);
		expect(enqueueRoleOp(db, { discordId: 'u1', roleId: 'r1', op: 'add' })).toBe(false);
		// 逆向きの操作は別物
		expect(enqueueRoleOp(db, { discordId: 'u1', roleId: 'r1', op: 'remove' })).toBe(true);
		expect(queueCounts(db).queued).toBe(2);
	});

	it('差分を add / remove に振り分ける', () => {
		const db = setup();
		const queued = queueRoleDiff(db, { discordId: 'u1', missing: ['r3'], unexpected: ['r2'] });
		expect(queued).toBe(2);
		const rows = db.exec<{ role_id: string; op: string }>('SELECT role_id, op FROM role_jobs ORDER BY op').toArray();
		expect(rows).toEqual([
			{ role_id: 'r3', op: 'add' },
			{ role_id: 'r2', op: 'remove' },
		]);
	});

	it('1ティックにつき1件だけ処理し、次の間隔を返す', async () => {
		const db = setup();
		queueRoleDiff(db, { discordId: 'u1', missing: ['r3'], unexpected: ['r2'] });
		const calls: string[] = [];
		const rest = {
			async addMemberRole(_g: string, userId: string, roleId: string) {
				calls.push(`add ${userId} ${roleId}`);
			},
			async removeMemberRole(_g: string, userId: string, roleId: string) {
				calls.push(`remove ${userId} ${roleId}`);
			},
		};

		const first = await runRoleQueueOnce({ db, guildId: 'g', rest });
		expect(first.processed).toHaveLength(1);
		expect(first.nextDelayMs).toBe(ROLE_QUEUE_SPACING_MS);

		const second = await runRoleQueueOnce({ db, guildId: 'g', rest });
		expect(second.processed).toHaveLength(1);
		expect(second.nextDelayMs).toBeNull();

		expect(calls).toHaveLength(2);
		expect(await runRoleQueueOnce({ db, guildId: 'g', rest })).toEqual({ processed: [], nextDelayMs: null });
		expect(queueCounts(db)).toEqual({ queued: 0, done: 2, failed: 0 });
	});

	it('404 は積み直さず失敗にする（退出済み・ロール削除）', async () => {
		const db = setup();
		enqueueRoleOp(db, { discordId: 'gone', roleId: 'r3', op: 'add' });
		const result = await runRoleQueueOnce({
			db,
			guildId: 'g',
			rest: {
				async addMemberRole() {
					throw Object.assign(new Error('discord api 404'), { status: 404 });
				},
				async removeMemberRole() {},
			},
		});
		expect(result.processed[0]?.ok).toBe(false);
		expect(queueCounts(db)).toEqual({ queued: 0, done: 0, failed: 1 });
	});

	it('一時的な失敗はバックオフして再試行し、上限で失敗にする', async () => {
		const db = setup();
		enqueueRoleOp(db, { discordId: 'u1', roleId: 'r3', op: 'add' }, 0);
		const rest = {
			async addMemberRole() {
				throw Object.assign(new Error('discord api 500'), { status: 500 });
			},
			async removeMemberRole() {},
		};

		for (let attempt = 1; attempt <= ROLE_QUEUE_MAX_ATTEMPTS; attempt += 1) {
			// not_before を過ぎた時刻で回す
			const at = attempt * (ROLE_QUEUE_BACKOFF_MS + 1);
			await runRoleQueueOnce({ db, guildId: 'g', rest, now: at });
		}

		expect(queueCounts(db)).toEqual({ queued: 0, done: 0, failed: 1 });
		const row = db.exec<{ attempts: number; last_error: string }>('SELECT attempts, last_error FROM role_jobs').toArray()[0];
		expect(row?.attempts).toBe(ROLE_QUEUE_MAX_ATTEMPTS);
		expect(row?.last_error).toContain('500');
	});

	it('次の due 時刻を返す（未来なら待つ）', () => {
		const db = setup();
		enqueueRoleOp(db, { discordId: 'u1', roleId: 'r1', op: 'add' }, 1_000);
		expect(nextDueDelay(db, 500)).toBe(500);
		expect(nextDueDelay(db, 1_000)).toBe(0);
		expect(claimDueJob(db, 999)).toBeNull();
		expect(claimDueJob(db, 1_000)?.roleId).toBe('r1');
	});
});
