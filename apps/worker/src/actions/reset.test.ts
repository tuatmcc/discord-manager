import { describe, expect, it, vi } from 'vitest';
import type { GuildAgentApi } from '../agent/api';
import type { MemberView } from '../agent/types';
import type { ResetCounts } from '../agent/ledger';
import type { DiscordRest } from '../discord/rest';
import { plainText } from '../discord/components';
import type { ActionContext, ActionResult } from './types';
import { memberReset, memberResetExecute } from './settings';

const TARGET = '222222222222222222';

const MEMBER: MemberView = {
	discordId: TARGET,
	displayName: 'OKAZU',
	status: 'active',
	grade: 3,
	joinedAt: 1,
	approvedAt: 1,
	leftAt: null,
	consentAt: 1,
	source: 'command',
	updatedAt: 1,
};

const COUNTS: ResetCounts = { profileFields: 9, yearRecords: 1, pending: 2, promotionTargets: 1, queuedRoles: 0 };

function replyText(result: ActionResult): string {
	if (result.kind === 'modal' || result.kind === 'pending') throw new Error('reply か error を期待した');
	return plainText(result.components);
}

function context(options: { member?: MemberView | null; counts?: ResetCounts; roles?: string[]; restStatus?: number } = {}) {
	const getMember = vi.fn(async () => options.member ?? null);
	const resetStats = vi.fn(async () => options.counts ?? COUNTS);
	const resetMember = vi.fn(async () => options.counts ?? COUNTS);
	const queueRoleRemovals = vi.fn(async (_discordId: string, roleIds: readonly string[]) => ({ queued: roleIds.length }));
	const recordAudit = vi.fn(async () => {});
	const getSettings = vi.fn(async () => ({ fiscalStartMonth: 4, maxGrade: 4, gradeRoleIds: { 3: 'r3', 4: 'r4' } }));
	const ledger = { getMember, resetStats, resetMember, queueRoleRemovals, recordAudit, getSettings } as unknown as GuildAgentApi;
	const restGetMember = vi.fn(async () => {
		if (options.restStatus !== undefined) throw Object.assign(new Error('discord api error'), { status: options.restStatus });
		return { roles: options.roles ?? ['r3', 'r9'] };
	});
	const ctx: ActionContext = {
		env: {} as Env,
		guildId: 'g',
		actor: { id: 'admin', name: 'admin', isAdmin: true },
		ledger,
		rest: { getMember: restGetMember } as unknown as DiscordRest,
		approval: { approvedBy: 'admin' },
	};
	return { ctx, getMember, resetStats, resetMember, queueRoleRemovals, recordAudit, restGetMember };
}

describe('member.reset', () => {
	it('消えるものを数えて承認待ちに積む（実行はまだしない）', async () => {
		const { ctx, resetMember } = context({ member: MEMBER });
		const result = await memberReset.run(ctx, { user: TARGET });
		expect(result.kind).toBe('pending');
		if (result.kind !== 'pending') throw new Error('pending を期待した');
		expect(result.actionId).toBe('member.reset.execute');
		expect(result.input).toEqual({ user: TARGET });
		expect(result.summary).toContain('登録のリセット');
		expect(result.summary).toContain('個人情報: 9 項目');
		expect(result.summary).toContain('承認待ち: 2 件');
		expect(result.summary).toContain('進級確認の対象: 1 件');
		expect(result.summary).toContain('元に戻せない');
		expect(resetMember).not.toHaveBeenCalled();
	});

	it('消すものが無ければ invalid で承認待ちを積まない', async () => {
		const { ctx } = context({ member: null, counts: { ...COUNTS, pending: 0 } });
		const result = await memberReset.run(ctx, { user: TARGET });
		expect(result.kind).toBe('error');
		if (result.kind !== 'error') return;
		expect(result.code).toBe('invalid');
		expect(replyText(result)).toContain('無い');
	});
});

describe('member.reset.execute', () => {
	it('台帳を消し、付いている学年ロールだけ外すキューに積む', async () => {
		const { ctx, resetMember, queueRoleRemovals, recordAudit } = context({ member: MEMBER });
		const result = await memberResetExecute.run(ctx, { user: TARGET });

		expect(resetMember).toHaveBeenCalledWith(TARGET);
		// r9 は学年ロールではないので触らない
		expect(queueRoleRemovals).toHaveBeenCalledWith(TARGET, ['r3']);
		expect(recordAudit).toHaveBeenCalledWith(expect.objectContaining({ action: 'member.reset', target: TARGET }));

		const body = replyText(result);
		expect(body).toContain('登録を消した');
		expect(body).toContain('個人情報: 9 項目');
		expect(body).toContain('進級確認の対象: 1 件');
		expect(body).toContain('学年ロール: 1 件');
		expect(body).toContain('もう一度 `/member apply` から登録を試せる');
	});

	it('ギルドに居なくても（404）台帳は消す', async () => {
		const { ctx, resetMember, queueRoleRemovals } = context({ member: MEMBER, restStatus: 404 });
		const result = await memberResetExecute.run(ctx, { user: TARGET });
		expect(resetMember).toHaveBeenCalledWith(TARGET);
		expect(queueRoleRemovals).not.toHaveBeenCalled();
		expect(replyText(result)).toContain('学年ロール: 外すものは無い');
	});
});
