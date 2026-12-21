import { describe, expect, it, vi } from 'vitest';
import { plainText } from '../discord/components';
import type { DiscordRest } from '../discord/rest';
import type { GuildRoleCatalog } from '../domain/role-catalog';
import type { RoleJobView } from '../domain/role-job';
import type { Member } from '../domain/types';
import type { StoreApi } from '../store/contract';
import { memberRoleBulkGrant, memberRoleGrant, memberRoleList, memberRoleRevoke, roleList } from './role';
import type { ActionContext, ActionResult } from './types';

const USER = '111111111111111111';
const USER_B = '444444444444444444';
const UNREGISTERED_USER = '555555555555555555';
const ROLE_A = '123456789012345678';
const ROLE_B = '987654321098765432';
const MANAGED_ROLE = '222222222222222222';
const ABOVE_ROLE = '333333333333333333';
const GUILD_ID = '900000000000000001';

const member: Member = {
	discordId: USER,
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

function role(id: string, name: string, position: number) {
	return { id, name, color: 0, position };
}

function catalog(overrides: Partial<GuildRoleCatalog> = {}): GuildRoleCatalog {
	return {
		assignable: [role(ROLE_A, '運営', 5)],
		blocked: [
			{ id: GUILD_ID, name: '@everyone', reason: 'everyone' },
			{ id: MANAGED_ROLE, name: 'BOT', reason: 'managed' },
			{ id: ABOVE_ROLE, name: '管理者', reason: 'above-bot' },
		],
		existingRoleIds: [GUILD_ID, ROLE_A, MANAGED_ROLE, ABOVE_ROLE],
		...overrides,
	};
}

function pendingJob(roleId: string, op: 'add' | 'remove'): RoleJobView {
	return {
		id: `rj-${roleId}-${op}`,
		discordId: USER,
		displayName: 'OKAZU',
		roleId,
		op,
		state: 'queued',
		attempts: 0,
		notBefore: 1,
		lastError: null,
		updatedAt: 2,
	};
}

function replyText(result: ActionResult): string {
	if (result.kind === 'modal' || result.kind === 'pending') throw new Error('reply か error を期待した');
	return plainText(result.components);
}

function context(
	options: {
		registered?: boolean;
		catalog?: GuildRoleCatalog;
		catalogError?: Error;
		queued?: boolean;
		alreadyPendingUsers?: string[];
		enqueueError?: Error;
		roles?: string[];
		pending?: RoleJobView[];
		restError?: { status: number } | Error;
	} = {},
) {
	const getMember = vi.fn(async (discordId: string) => (options.registered === false || discordId === UNREGISTERED_USER ? null : member));
	const getGuildRoleCatalog = vi.fn(async () => {
		if (options.catalogError) throw options.catalogError;
		return options.catalog ?? catalog();
	});
	const enqueueRoleOp = vi.fn(async (input: { discordId: string; roleId: string; op: 'add' | 'remove' }) => {
		if (options.enqueueError) throw options.enqueueError;
		if (options.queued !== undefined) return { queued: options.queued };
		return { queued: !(options.alreadyPendingUsers ?? []).includes(input.discordId) };
	});
	const listRoleJobs = vi.fn(async () => options.pending ?? []);
	const getDiscordMember = vi.fn(async () => {
		if (options.restError) throw options.restError;
		return { roles: options.roles ?? [] };
	});
	const store = { getMember, getGuildRoleCatalog, enqueueRoleOp, listRoleJobs } as unknown as StoreApi;
	const rest = { guildId: GUILD_ID, getMember: getDiscordMember } as unknown as DiscordRest;
	const ctx: ActionContext = { actor: { id: 'admin', name: 'admin', isAdmin: true }, store, rest, approval: null };
	return { ctx, getMember, getGuildRoleCatalog, enqueueRoleOp, listRoleJobs, getDiscordMember };
}

describe('role.list', () => {
	it('割り当て可能なロールを data 付きで返す', async () => {
		const roles = [role(ROLE_A, '運営', 5), role(ROLE_B, '学部1年', 1)];
		const { ctx, getGuildRoleCatalog } = context({ catalog: catalog({ assignable: roles }) });

		const reply = await roleList.run(ctx, {});

		expect(reply.kind).toBe('reply');
		if (reply.kind !== 'reply') return;
		expect(reply.data).toEqual({ roles });
		expect(replyText(reply)).toContain(`<@&${ROLE_A}> 運営`);
		expect(replyText(reply)).toContain(`<@&${ROLE_B}> 学部1年`);
		expect(getGuildRoleCatalog).toHaveBeenCalledTimes(1);
	});

	it('割り当て可能なロールが無ければその旨を返す', async () => {
		const { ctx } = context({ catalog: catalog({ assignable: [] }) });

		const reply = await roleList.run(ctx, {});

		expect(reply.kind).toBe('reply');
		if (reply.kind !== 'reply') return;
		expect(reply.data).toEqual({ roles: [] });
		expect(replyText(reply)).toContain('割り当て可能なロールはありません');
	});

	it('Discord からロール一覧を取得できなければ unavailable', async () => {
		const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
		try {
			const { ctx } = context({ catalogError: new Error('boom') });

			const reply = await roleList.run(ctx, {});

			expect(reply.kind).toBe('error');
			if (reply.kind !== 'error') return;
			expect(reply.code).toBe('unavailable');
			expect(replyText(reply)).toContain('時間をおいてもう一度試してください');
		} finally {
			spy.mockRestore();
		}
	});
});

describe('member.role.list', () => {
	it('現在のロールと反映待ちを返し、対象のキューだけを読む', async () => {
		const { ctx, listRoleJobs } = context({
			roles: [ROLE_A],
			pending: [pendingJob(ROLE_B, 'add'), pendingJob(ROLE_A, 'remove')],
		});

		const reply = await memberRoleList.run(ctx, { user: USER });

		expect(reply.kind).toBe('reply');
		if (reply.kind !== 'reply') return;
		expect(listRoleJobs).toHaveBeenCalledWith({ discordId: USER, states: ['queued'], limit: 100 });
		expect(reply.data).toEqual({
			user: USER,
			roles: [ROLE_A],
			pending: [
				{ roleId: ROLE_B, op: 'add' },
				{ roleId: ROLE_A, op: 'remove' },
			],
		});
		const body = replyText(reply);
		expect(body).toContain(`<@${USER}> の現在のロール`);
		expect(body).toContain(`- <@&${ROLE_A}>`);
		expect(body).toContain(`付与 <@&${ROLE_B}>`);
		expect(body).toContain(`解除 <@&${ROLE_A}>`);
	});

	it('ロールも反映待ちも無ければ「なし」と返す', async () => {
		const { ctx } = context();

		const reply = await memberRoleList.run(ctx, { user: USER });

		expect(reply.kind).toBe('reply');
		if (reply.kind !== 'reply') return;
		expect(replyText(reply)).toContain('- なし');
		expect(replyText(reply)).not.toContain('反映待ち');
	});

	it('未登録ユーザーは invalid で、Discord を読まない', async () => {
		const { ctx, getDiscordMember } = context({ registered: false });

		const reply = await memberRoleList.run(ctx, { user: USER });

		expect(reply.kind).toBe('error');
		if (reply.kind !== 'error') return;
		expect(reply.code).toBe('invalid');
		expect(replyText(reply)).toContain('登録されていません');
		expect(getDiscordMember).not.toHaveBeenCalled();
	});

	it('Discord サーバーにいないユーザーは invalid', async () => {
		const { ctx } = context({ restError: { status: 404 } });

		const reply = await memberRoleList.run(ctx, { user: USER });

		expect(reply.kind).toBe('error');
		if (reply.kind !== 'error') return;
		expect(reply.code).toBe('invalid');
		expect(replyText(reply)).toContain('Discord サーバーにいません');
	});

	it('メンバー取得に失敗したら unavailable', async () => {
		const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
		try {
			const { ctx } = context({ restError: { status: 500 } });

			const reply = await memberRoleList.run(ctx, { user: USER });

			expect(reply.kind).toBe('error');
			if (reply.kind !== 'error') return;
			expect(reply.code).toBe('unavailable');
			expect(replyText(reply)).toContain('時間をおいてもう一度試してください');
		} finally {
			spy.mockRestore();
		}
	});
});

describe('member.role.grant', () => {
	it('割り当て可能なロールの付与をキューに積む', async () => {
		const { ctx, enqueueRoleOp } = context();

		const reply = await memberRoleGrant.run(ctx, { user: USER, roleId: ROLE_A });

		expect(reply.kind).toBe('reply');
		if (reply.kind !== 'reply') return;
		expect(enqueueRoleOp).toHaveBeenCalledWith({ discordId: USER, roleId: ROLE_A, op: 'add' });
		expect(reply.data).toEqual({ user: USER, roleId: ROLE_A, op: 'add', queued: true });
		expect(replyText(reply)).toContain(`<@${USER}> への <@&${ROLE_A}> の付与を予約しました`);
	});

	it('すでに同じ付与が反映待ちならその旨を返す', async () => {
		const { ctx } = context({ queued: false });

		const reply = await memberRoleGrant.run(ctx, { user: USER, roleId: ROLE_A });

		expect(reply.kind).toBe('reply');
		if (reply.kind !== 'reply') return;
		expect(reply.data).toEqual({ user: USER, roleId: ROLE_A, op: 'add', queued: false });
		expect(replyText(reply)).toContain('すでに反映待ちです');
	});

	it('@everyone は invalid で、ロール一覧を取りに行かない', async () => {
		const { ctx, getGuildRoleCatalog, enqueueRoleOp } = context();

		const reply = await memberRoleGrant.run(ctx, { user: USER, roleId: GUILD_ID });

		expect(reply.kind).toBe('error');
		if (reply.kind !== 'error') return;
		expect(reply.code).toBe('invalid');
		expect(replyText(reply)).toContain('@everyone は付与できません');
		expect(getGuildRoleCatalog).not.toHaveBeenCalled();
		expect(enqueueRoleOp).not.toHaveBeenCalled();
	});

	it('未登録ユーザーは invalid で、ロール一覧を取りに行かない', async () => {
		const { ctx, getGuildRoleCatalog, enqueueRoleOp } = context({ registered: false });

		const reply = await memberRoleGrant.run(ctx, { user: USER, roleId: ROLE_A });

		expect(reply.kind).toBe('error');
		if (reply.kind !== 'error') return;
		expect(reply.code).toBe('invalid');
		expect(replyText(reply)).toContain('登録されていません');
		expect(getGuildRoleCatalog).not.toHaveBeenCalled();
		expect(enqueueRoleOp).not.toHaveBeenCalled();
	});

	it('存在しないロールは invalid で、キューに積まない', async () => {
		const { ctx, enqueueRoleOp } = context();

		const reply = await memberRoleGrant.run(ctx, { user: USER, roleId: ROLE_B });

		expect(reply.kind).toBe('error');
		if (reply.kind !== 'error') return;
		expect(reply.code).toBe('invalid');
		expect(replyText(reply)).toContain(`ロール ${ROLE_B} はこのサーバーにありません`);
		expect(enqueueRoleOp).not.toHaveBeenCalled();
	});

	it('連携アプリの managed ロールは invalid', async () => {
		const { ctx, enqueueRoleOp } = context();

		const reply = await memberRoleGrant.run(ctx, { user: USER, roleId: MANAGED_ROLE });

		expect(reply.kind).toBe('error');
		if (reply.kind !== 'error') return;
		expect(reply.code).toBe('invalid');
		expect(replyText(reply)).toContain('「BOT」は連携アプリが管理しているため付与できません');
		expect(enqueueRoleOp).not.toHaveBeenCalled();
	});

	it('bot の最高位以上のロールは invalid', async () => {
		const { ctx, enqueueRoleOp } = context();

		const reply = await memberRoleGrant.run(ctx, { user: USER, roleId: ABOVE_ROLE });

		expect(reply.kind).toBe('error');
		if (reply.kind !== 'error') return;
		expect(reply.code).toBe('invalid');
		expect(replyText(reply)).toContain('「管理者」は bot の最高位ロール以上にあるため付与できません');
		expect(enqueueRoleOp).not.toHaveBeenCalled();
	});

	it('ロール一覧の取得に失敗したら unavailable', async () => {
		const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
		try {
			const { ctx, enqueueRoleOp } = context({ catalogError: new Error('boom') });

			const reply = await memberRoleGrant.run(ctx, { user: USER, roleId: ROLE_A });

			expect(reply.kind).toBe('error');
			if (reply.kind !== 'error') return;
			expect(reply.code).toBe('unavailable');
			expect(enqueueRoleOp).not.toHaveBeenCalled();
		} finally {
			spy.mockRestore();
		}
	});

	it('キューへの投入に失敗したら unavailable', async () => {
		const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
		try {
			const { ctx } = context({ enqueueError: new Error('boom') });

			const reply = await memberRoleGrant.run(ctx, { user: USER, roleId: ROLE_A });

			expect(reply.kind).toBe('error');
			if (reply.kind !== 'error') return;
			expect(reply.code).toBe('unavailable');
			expect(replyText(reply)).toContain('予約できませんでした');
		} finally {
			spy.mockRestore();
		}
	});
});

describe('member.role.bulkGrant', () => {
	it('重複を除いた各メンバーに同じロールの付与を予約する', async () => {
		const { ctx, enqueueRoleOp } = context();

		const reply = await memberRoleBulkGrant.run(ctx, { roleId: ROLE_A, users: [USER, USER_B, USER] });

		expect(reply.kind).toBe('reply');
		if (reply.kind !== 'reply') return;
		expect(enqueueRoleOp).toHaveBeenCalledTimes(2);
		expect(enqueueRoleOp).toHaveBeenCalledWith({ discordId: USER, roleId: ROLE_A, op: 'add' });
		expect(enqueueRoleOp).toHaveBeenCalledWith({ discordId: USER_B, roleId: ROLE_A, op: 'add' });
		expect(reply.data).toEqual({
			roleId: ROLE_A,
			results: [
				{ user: USER, queued: true },
				{ user: USER_B, queued: true },
			],
		});
		expect(replyText(reply)).toContain(`<@&${ROLE_A}> を 2 人に付与する予約をしました（新規 2 人）`);
	});

	it('すでに反映待ちのメンバーがあれば新規と既存を分けて返す', async () => {
		const { ctx } = context({ alreadyPendingUsers: [USER_B] });

		const reply = await memberRoleBulkGrant.run(ctx, { roleId: ROLE_A, users: [USER, USER_B] });

		expect(reply.kind).toBe('reply');
		if (reply.kind !== 'reply') return;
		expect(reply.data).toEqual({
			roleId: ROLE_A,
			results: [
				{ user: USER, queued: true },
				{ user: USER_B, queued: false },
			],
		});
		expect(replyText(reply)).toContain('新規 1 人、すでに反映待ち 1 人');
	});

	it('全員すでに反映待ちならその旨を返す', async () => {
		const { ctx } = context({ queued: false });

		const reply = await memberRoleBulkGrant.run(ctx, { roleId: ROLE_A, users: [USER, USER_B] });

		expect(reply.kind).toBe('reply');
		if (reply.kind !== 'reply') return;
		expect(replyText(reply)).toContain('対象の 2 人全員ですでに反映待ちです');
	});

	it('未登録のユーザーが含まれると何も予約せず、ロール一覧も取りに行かない', async () => {
		const { ctx, getGuildRoleCatalog, enqueueRoleOp } = context();

		const reply = await memberRoleBulkGrant.run(ctx, { roleId: ROLE_A, users: [USER, UNREGISTERED_USER] });

		expect(reply.kind).toBe('error');
		if (reply.kind !== 'error') return;
		expect(reply.code).toBe('invalid');
		expect(replyText(reply)).toContain(`<@${UNREGISTERED_USER}> は登録されていません`);
		expect(getGuildRoleCatalog).not.toHaveBeenCalled();
		expect(enqueueRoleOp).not.toHaveBeenCalled();
	});

	it('@everyone は invalid で、何も取りに行かない', async () => {
		const { ctx, getMember, getGuildRoleCatalog, enqueueRoleOp } = context();

		const reply = await memberRoleBulkGrant.run(ctx, { roleId: GUILD_ID, users: [USER] });

		expect(reply.kind).toBe('error');
		if (reply.kind !== 'error') return;
		expect(reply.code).toBe('invalid');
		expect(replyText(reply)).toContain('@everyone は付与できません');
		expect(getMember).not.toHaveBeenCalled();
		expect(getGuildRoleCatalog).not.toHaveBeenCalled();
		expect(enqueueRoleOp).not.toHaveBeenCalled();
	});

	it('割り当て可能でないロールは invalid で、キューに積まない', async () => {
		const { ctx, enqueueRoleOp } = context();

		const reply = await memberRoleBulkGrant.run(ctx, { roleId: MANAGED_ROLE, users: [USER, USER_B] });

		expect(reply.kind).toBe('error');
		if (reply.kind !== 'error') return;
		expect(reply.code).toBe('invalid');
		expect(replyText(reply)).toContain('「BOT」は連携アプリが管理しているため付与できません');
		expect(enqueueRoleOp).not.toHaveBeenCalled();
	});

	it('ロール一覧の取得に失敗したら unavailable', async () => {
		const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
		try {
			const { ctx, enqueueRoleOp } = context({ catalogError: new Error('boom') });

			const reply = await memberRoleBulkGrant.run(ctx, { roleId: ROLE_A, users: [USER] });

			expect(reply.kind).toBe('error');
			if (reply.kind !== 'error') return;
			expect(reply.code).toBe('unavailable');
			expect(enqueueRoleOp).not.toHaveBeenCalled();
		} finally {
			spy.mockRestore();
		}
	});

	it('キューへの投入に失敗したら unavailable', async () => {
		const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
		try {
			const { ctx } = context({ enqueueError: new Error('boom') });

			const reply = await memberRoleBulkGrant.run(ctx, { roleId: ROLE_A, users: [USER] });

			expect(reply.kind).toBe('error');
			if (reply.kind !== 'error') return;
			expect(reply.code).toBe('unavailable');
			expect(replyText(reply)).toContain('予約できませんでした');
		} finally {
			spy.mockRestore();
		}
	});
});

describe('member.role.revoke', () => {
	it('割り当て可能なロールの解除をキューに積む', async () => {
		const { ctx, enqueueRoleOp } = context();

		const reply = await memberRoleRevoke.run(ctx, { user: USER, roleId: ROLE_A });

		expect(reply.kind).toBe('reply');
		if (reply.kind !== 'reply') return;
		expect(enqueueRoleOp).toHaveBeenCalledWith({ discordId: USER, roleId: ROLE_A, op: 'remove' });
		expect(reply.data).toEqual({ user: USER, roleId: ROLE_A, op: 'remove', queued: true });
		expect(replyText(reply)).toContain(`<@${USER}> への <@&${ROLE_A}> の解除を予約しました`);
	});

	it('操作できないロールは「解除できません」と返す', async () => {
		const { ctx, enqueueRoleOp } = context();

		const reply = await memberRoleRevoke.run(ctx, { user: USER, roleId: MANAGED_ROLE });

		expect(reply.kind).toBe('error');
		if (reply.kind !== 'error') return;
		expect(reply.code).toBe('invalid');
		expect(replyText(reply)).toContain('「BOT」は連携アプリが管理しているため解除できません');
		expect(enqueueRoleOp).not.toHaveBeenCalled();
	});
});
