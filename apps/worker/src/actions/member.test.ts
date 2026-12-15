import { describe, expect, it, vi } from 'vitest';
import type { StoreApi } from '../store/contract';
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

function context(options: { syncError?: Error } = {}) {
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
	const syncMemberRoles = vi.fn(async () => {
		if (options.syncError) throw options.syncError;
		return { queued: 1 };
	});
	const store = { upsertMember, syncMemberRoles } as unknown as StoreApi;
	const ctx: ActionContext = {
		actor: { id: 'admin', name: 'admin', isAdmin: true },
		store,
		rest: {} as DiscordRest,
		approval: { approvedBy: 'admin' },
	};
	return { ctx, upsertMember, syncMemberRoles };
}

describe('member.register.execute', () => {
	it('承認済み申請を在籍として登録し、ロール付与キューに追加する', async () => {
		const { ctx, upsertMember, syncMemberRoles } = context();
		const reply = await memberRegisterExecute.run(ctx, {
			user: TARGET,
			username: 'okazu',
			display_name: 'OKAZU',
			grade: 3,
			full_name: '岡図 太郎',
			student_id: '1234567',
			activate: true,
		});
		expect(replyText(reply)).toContain('登録しました。');
		expect(replyText(reply)).toContain('学年ロール: 1 件をキューに追加しました。');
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
		expect(syncMemberRoles).toHaveBeenCalledWith(TARGET);
	});

	it('ロール同期が失敗しても登録自体は成立させる', async () => {
		const { ctx, upsertMember, syncMemberRoles } = context({ syncError: new Error('boom') });
		const reply = await memberRegisterExecute.run(ctx, {
			user: TARGET,
			display_name: 'OKAZU',
			activate: true,
		});
		expect(replyText(reply)).toContain('登録しました。');
		expect(replyText(reply)).toContain('同期に失敗しました');
		expect(upsertMember).toHaveBeenCalled();
		expect(syncMemberRoles).toHaveBeenCalledWith(TARGET);
	});

	it('学年が未設定ならその場で知らせる', async () => {
		const { ctx } = context();
		const reply = await memberRegisterExecute.run(ctx, { user: TARGET, display_name: 'OKAZU', activate: true });
		expect(replyText(reply)).toContain('学年が未設定');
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
