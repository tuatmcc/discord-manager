import { describe, expect, it, vi } from 'vitest';
import type { MemberRoleApplyResult, StoreApi } from '../store/contract';
import type { Member, NewMember } from '../domain/types';
import type { DiscordRest } from '../discord/rest';
import { plainText } from '../discord/components';
import type { ActionContext, ActionResult } from './types';
import { memberSync, memberRegisterExecute, memberRoles } from './member';

const TARGET = '111111111111111111';

function replyText(result: ActionResult): string {
	if (result.kind !== 'reply') throw new Error('reply を期待した');
	return plainText(result.components);
}

function context(options: { syncError?: Error; applied?: MemberRoleApplyResult } = {}) {
	const upsertMember = vi.fn(async (input: NewMember): Promise<Member> => ({
		discordId: input.discordId,
		displayName: input.displayName,
		status: input.status ?? 'pending',
		grade: input.grade ?? null,
		joinedAt: 1,
		approvedAt: null,
		leftAt: null,
		consentAt: input.consentAt ?? null,
		source: input.source ?? null,
		updatedAt: 1,
	}));
	const applyMemberRoles = vi.fn(async (): Promise<MemberRoleApplyResult> => {
		if (options.syncError) throw options.syncError;
		return options.applied ?? { blocker: null, added: ['222222222222222222'], removed: [], queued: 0, error: null };
	});
	const store = { upsertMember, applyMemberRoles } as unknown as StoreApi;
	const ctx: ActionContext = {
		actor: { id: 'admin', name: 'admin', isAdmin: true },
		store,
		rest: {} as DiscordRest,
		approval: { approvedBy: 'admin' },
	};
	return { ctx, upsertMember, applyMemberRoles };
}

describe('member.register.execute', () => {
	it('承認済み申請を在籍として登録し、学年ロールをその場で付与する', async () => {
		const { ctx, upsertMember, applyMemberRoles } = context();
		const reply = await memberRegisterExecute.run(ctx, {
			user: TARGET,
			username: 'okazu',
			display_name: 'OKAZU',
			grade: 3,
			full_name: '岡図 太郎',
			student_id: '1234567',
			activate: true,
		});
		const body = replyText(reply);
		expect(body).toContain('登録しました。');
		expect(body).toContain('学年ロール: <@&222222222222222222> を付与しました。');
		expect(body).not.toContain('full_name');
		expect(body).not.toContain('個人情報');
		expect(upsertMember).toHaveBeenCalledWith(
			expect.objectContaining({
				discordId: TARGET,
				username: 'okazu',
				displayName: 'OKAZU',
				grade: 3,
				status: 'active',
				profile: { full_name: '岡図 太郎', student_id: '1234567' },
			}),
		);
		expect(applyMemberRoles).toHaveBeenCalledWith(TARGET);
	});

	it('ロール同期が失敗しても登録自体は成立させる', async () => {
		const { ctx, upsertMember, applyMemberRoles } = context({ syncError: new Error('boom') });
		const reply = await memberRegisterExecute.run(ctx, {
			user: TARGET,
			display_name: 'OKAZU',
			activate: true,
		});
		expect(replyText(reply)).toContain('登録しました。');
		expect(replyText(reply)).toContain('同期に失敗しました');
		expect(upsertMember).toHaveBeenCalled();
		expect(applyMemberRoles).toHaveBeenCalledWith(TARGET);
	});

	it('学年が未設定ならその場で知らせる', async () => {
		const { ctx } = context({ applied: { blocker: 'unknown-grade', added: [], removed: [], queued: 0, error: null } });
		const reply = await memberRegisterExecute.run(ctx, { user: TARGET, display_name: 'OKAZU', activate: true });
		expect(replyText(reply)).toContain('学年が未設定');
	});

	it('学年とロールの対応が無ければ、付与できなかった理由を返す', async () => {
		const { ctx } = context({ applied: { blocker: 'no-mapping', added: [], removed: [], queued: 0, error: null } });
		const reply = await memberRegisterExecute.run(ctx, {
			user: TARGET,
			display_name: 'OKAZU',
			grade: 3,
			activate: true,
		});
		expect(replyText(reply)).toContain('学部3年のロールが未設定のため付与していません');
	});

	it('一時的な失敗は再試行に回したことを返す', async () => {
		const { ctx } = context({
			applied: { blocker: null, added: [], removed: [], queued: 1, error: 'discord api 500' },
		});
		const reply = await memberRegisterExecute.run(ctx, {
			user: TARGET,
			display_name: 'OKAZU',
			grade: 3,
			activate: true,
		});
		const body = replyText(reply);
		expect(body).toContain('変更できませんでした（1 件を再試行キューに追加しました）');
		expect(body).toContain('discord api 500');
	});
});

describe('member.roles.check', () => {
	function checkContext(member: Member) {
		const store = {
			getMemberDetail: async () => ({ member, profile: {}, history: [] }),
			getSettings: async () => ({ fiscalStartMonth: 4, gradeRoleIds: { 3: 'r3' }, approvalChannelId: null, autoRollover: false }),
		} as unknown as StoreApi;
		const rest = {
			getMember: async () => ({ roles: ['r3'] }),
			getGuildRoles: async () => [{ id: 'r3' }],
		} as unknown as DiscordRest;
		const ctx: ActionContext = { actor: { id: 'admin', name: 'admin', isAdmin: true }, store, rest, approval: null };
		return ctx;
	}

	const baseMember: Member = {
		discordId: TARGET,
		displayName: 'OKAZU',
		status: 'active',
		grade: 3,
		joinedAt: 1,
		approvedAt: 2,
		leftAt: null,
		consentAt: 1,
		source: 'command',
		updatedAt: 3,
	};

	it('非在籍者は学年なしとして判定し、data でも返す', async () => {
		const reply = await memberRoles.run(checkContext({ ...baseMember, status: 'left' }), { user: TARGET });

		expect(reply.kind).toBe('reply');
		if (reply.kind !== 'reply') return;
		expect(reply.data).toMatchObject({ status: 'left', grade: 3, effectiveGrade: null, evaluable: false, blocker: 'unknown-grade' });
		expect(replyText(reply)).toContain('在籍者でないため同期対象外です');
	});

	it('未登録ユーザーは invalid で返す', async () => {
		const ctx = checkContext(baseMember);
		Object.assign(ctx.store, { getMemberDetail: async () => null });

		const reply = await memberRoles.run(ctx, { user: TARGET });

		expect(reply.kind).toBe('error');
		if (reply.kind !== 'error') return;
		expect(reply.code).toBe('invalid');
	});
});

describe('member.sync', () => {
	it('全員同期は結果を data でも返す', async () => {
		const ctx = context().ctx;
		const syncMembers = vi.fn(async () => ({ checked: 3, left: 1, reactivated: 2, enqueued: 2 }));
		Object.assign(ctx.store, { syncMembers });

		const reply = await memberSync.run(ctx, {});

		expect(reply.kind).toBe('reply');
		if (reply.kind !== 'reply') return;
		expect(reply.data).toEqual({ checked: 3, left: 1, reactivated: 2, enqueued: 2 });
		expect(syncMembers).toHaveBeenCalledWith(undefined);
		expect(replyText(reply)).toContain('学年ロールの再同期をキューに追加 2 人');
	});

	it('1人同期は対象を指定して data に user を含める', async () => {
		const ctx = context().ctx;
		const syncMembers = vi.fn(async () => ({ checked: 1, left: 0, reactivated: 1, enqueued: 1 }));
		Object.assign(ctx.store, { getMember: async () => ({ discordId: TARGET }), syncMembers });

		const reply = await memberSync.run(ctx, { user: TARGET });

		expect(reply.kind).toBe('reply');
		if (reply.kind !== 'reply') return;
		expect(reply.data).toEqual({ user: TARGET, checked: 1, left: 0, reactivated: 1, enqueued: 1 });
		expect(syncMembers).toHaveBeenCalledWith(TARGET);
	});

	it('未登録ユーザーの1人同期は invalid で、同期を呼ばない', async () => {
		const ctx = context().ctx;
		const syncMembers = vi.fn(async () => ({ checked: 1, left: 0, reactivated: 0, enqueued: 0 }));
		Object.assign(ctx.store, { getMember: async () => null, syncMembers });

		const reply = await memberSync.run(ctx, { user: TARGET });

		expect(reply.kind).toBe('error');
		if (reply.kind !== 'error') return;
		expect(reply.code).toBe('invalid');
		expect(syncMembers).not.toHaveBeenCalled();
	});

	it('同期に失敗したら unavailable の error を返す', async () => {
		const ctx = context().ctx;
		Object.assign(ctx.store, {
			syncMembers: async () => {
				throw new Error('boom');
			},
		});
		const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
		try {
			const reply = await memberSync.run(ctx, {});
			expect(reply.kind).toBe('error');
			if (reply.kind !== 'error') return;
			expect(reply.code).toBe('unavailable');
		} finally {
			spy.mockRestore();
		}
	});
});
