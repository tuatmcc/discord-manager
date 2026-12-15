import type { APIRole, RESTGetAPIGuildChannelsResult } from 'discord-api-types/v10';
import { ChannelType } from 'discord-api-types/v10';
import { describe, expect, it, vi } from 'vitest';
import type { StoreApi } from '../store/contract';
import * as queries from '../agent/queries';
import { withTestDatabase, type TestDatabase } from '../testing/test-database';
import { plainText } from '../discord/components';
import type { DiscordRest } from '../discord/rest';
import { approvalChannelClear, approvalChannelSet, autoRolloverSet, gradeRoleClear, gradeRoleSet, memberRolesSync } from './settings';
import type { ActionContext, ActionResult } from './types';

const GUILD_ID = '967510601578446941';
const ROLE_A = '123456789012345678';
const ROLE_B = '987654321098765432';
const CHANNEL_A = '111111111111111111';
const CHANNEL_B = '222222222222222222';

function role(id: string, managed = false): APIRole {
	return { id, name: `role-${id}`, managed } as APIRole;
}

function channel(id: string, name: string, type: ChannelType = ChannelType.GuildText, position = 0) {
	return { id, name, type, position } as RESTGetAPIGuildChannelsResult[number];
}

function replyText(result: ActionResult): string {
	if (result.kind === 'modal' || result.kind === 'pending') throw new Error('reply か error を期待した');
	return plainText(result.components);
}

function context(
	db: TestDatabase,
	options: { guildId?: string; roles?: APIRole[]; channels?: RESTGetAPIGuildChannelsResult; restError?: Error } = {},
): ActionContext {
	const setGradeRole = async (grade: number, roleId: string) => ({ ...queries.setGradeRole(db, grade, roleId), enqueued: 2 });
	const clearGradeRole = async (grade: number) => {
		queries.clearGradeRole(db, grade);
		return { settings: queries.readSettings(db), enqueued: 2 };
	};
	const setApprovalChannel = async (channelId: string | null) => queries.setApprovalChannel(db, channelId);
	const setAutoRollover = async (enabled: boolean) => queries.setAutoRollover(db, enabled);
	const roles = options.roles ?? [role(ROLE_A), role(ROLE_B)];
	const rest = {
		guildId: options.guildId ?? GUILD_ID,
		async getGuildRoles() {
			if (options.restError) throw options.restError;
			return roles;
		},
		async getGuildChannels() {
			if (options.restError) throw options.restError;
			return options.channels ?? [];
		},
	} as unknown as DiscordRest;
	return {
		actor: { id: 'admin', name: 'admin', isAdmin: true },
		store: { setGradeRole, clearGradeRole, setApprovalChannel, setAutoRollover } as unknown as StoreApi,
		rest,
		approval: null,
	};
}

describe('member.roles.set', () => {
	it('サーバーにないロールは invalid で、登録情報を書かない', () =>
		withTestDatabase(async (db) => {
			const reply = await gradeRoleSet.run(context(db, { roles: [role(ROLE_B)] }), { grade: 2, roleId: ROLE_A });

			expect(reply.kind).toBe('error');
			if (reply.kind !== 'error') return;
			expect(reply.code).toBe('invalid');
			expect(replyText(reply)).toContain(ROLE_A);
			expect(replyText(reply)).toContain('このサーバーにありません');
			expect(queries.readSettings(db).gradeRoleIds).toEqual({});
		}));

	it('@everyone は invalid で、登録情報を書かない', () =>
		withTestDatabase(async (db) => {
			const reply = await gradeRoleSet.run(context(db, { guildId: GUILD_ID, roles: [role(GUILD_ID)] }), {
				grade: 2,
				roleId: GUILD_ID,
			});

			expect(reply.kind).toBe('error');
			if (reply.kind !== 'error') return;
			expect(reply.code).toBe('invalid');
			expect(replyText(reply)).toContain('@everyone');
			expect(queries.readSettings(db).gradeRoleIds).toEqual({});
		}));

	it('@everyone は Discord 不達でも invalid（ロール一覧を取りに行かない）', () =>
		withTestDatabase(async (db) => {
			const reply = await gradeRoleSet.run(context(db, { guildId: GUILD_ID, restError: new Error('boom') }), {
				grade: 2,
				roleId: GUILD_ID,
			});

			expect(reply.kind).toBe('error');
			if (reply.kind !== 'error') return;
			expect(reply.code).toBe('invalid');
			expect(replyText(reply)).toContain('@everyone');
			expect(queries.readSettings(db).gradeRoleIds).toEqual({});
		}));

	it('連携アプリの managed ロールは invalid で、登録情報を書かない', () =>
		withTestDatabase(async (db) => {
			const reply = await gradeRoleSet.run(context(db, { roles: [role(ROLE_A, true)] }), { grade: 2, roleId: ROLE_A });

			expect(reply.kind).toBe('error');
			if (reply.kind !== 'error') return;
			expect(reply.code).toBe('invalid');
			expect(replyText(reply)).toContain(`「role-${ROLE_A}」`);
			expect(replyText(reply)).toContain('連携アプリ');
			expect(replyText(reply)).not.toContain('<@&');
			expect(queries.readSettings(db).gradeRoleIds).toEqual({});
		}));

	it('存在しないロールは ID をそのまま出し、バッククォートを使わない', () =>
		withTestDatabase(async (db) => {
			const reply = await gradeRoleSet.run(context(db, { roles: [] }), { grade: 2, roleId: ROLE_A });

			expect(reply.kind).toBe('error');
			if (reply.kind !== 'error') return;
			expect(replyText(reply)).toContain(`ロール ${ROLE_A} はこのサーバーにありません`);
			expect(replyText(reply)).not.toContain('`');
		}));

	it('REST でロール一覧を取得できなければ unavailable で、登録情報を書かない', () =>
		withTestDatabase(async (db) => {
			const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
			try {
				const reply = await gradeRoleSet.run(context(db, { restError: new Error('boom') }), { grade: 2, roleId: ROLE_A });

				expect(reply.kind).toBe('error');
				if (reply.kind !== 'error') return;
				expect(reply.code).toBe('unavailable');
				expect(replyText(reply)).toContain('時間をおいてもう一度試してください');
				expect(queries.readSettings(db).gradeRoleIds).toEqual({});
			} finally {
				spy.mockRestore();
			}
		}));

	it('別の学年が使っているロールは conflict で、設定せず相手の学年を返す', () =>
		withTestDatabase(async (db) => {
			await gradeRoleSet.run(context(db), { grade: 2, roleId: ROLE_A });

			const reply = await gradeRoleSet.run(context(db), { grade: 3, roleId: ROLE_A });

			expect(reply.kind).toBe('error');
			if (reply.kind !== 'error') return;
			expect(reply.code).toBe('conflict');
			expect(replyText(reply)).toContain('学部2年');
			expect(replyText(reply)).toContain('先にそちらを外してください');
			expect(queries.readSettings(db).gradeRoleIds).toEqual({ 2: ROLE_A });
		}));

	it('別のロールなら設定する', () =>
		withTestDatabase(async (db) => {
			await gradeRoleSet.run(context(db), { grade: 2, roleId: ROLE_A });

			const reply = await gradeRoleSet.run(context(db), { grade: 3, roleId: ROLE_B });

			expect(reply.kind).toBe('reply');
			expect(replyText(reply)).toContain('学部3年');
			expect(replyText(reply)).toContain('2 人を再同期キューに追加しました');
			expect(queries.readSettings(db).gradeRoleIds).toEqual({ 2: ROLE_A, 3: ROLE_B });
		}));

	it('登録情報に残った使用しない学年が相手でも、落ちずに7年として返す', () =>
		withTestDatabase(async (db) => {
			queries.setGradeRole(db, 7, ROLE_A);

			const reply = await gradeRoleSet.run(context(db), { grade: 2, roleId: ROLE_A });

			expect(reply.kind).toBe('error');
			if (reply.kind !== 'error') return;
			expect(reply.code).toBe('conflict');
			expect(replyText(reply)).toContain('7年');
			expect(replyText(reply)).toContain('先にそちらを外してください');
			expect(queries.readSettings(db).gradeRoleIds).toEqual({ 7: ROLE_A });
		}));
});

describe('pending.channel.set', () => {
	it('テキストチャンネルを通知先に保存する', () =>
		withTestDatabase(async (db) => {
			const reply = await approvalChannelSet.run(context(db, { channels: [channel(CHANNEL_A, 'general')] }), {
				channelId: CHANNEL_A,
			});

			expect(reply.kind).toBe('reply');
			expect(replyText(reply)).toContain(`<#${CHANNEL_A}>`);
			expect(queries.readSettings(db).approvalChannelId).toBe(CHANNEL_A);
		}));

	it('アナウンスチャンネルも通知先にできる', () =>
		withTestDatabase(async (db) => {
			const reply = await approvalChannelSet.run(context(db, { channels: [channel(CHANNEL_A, 'news', ChannelType.GuildAnnouncement)] }), {
				channelId: CHANNEL_A,
			});

			expect(reply.kind).toBe('reply');
			expect(queries.readSettings(db).approvalChannelId).toBe(CHANNEL_A);
		}));

	it('テキスト以外のチャンネルは invalid で、設定しない', () =>
		withTestDatabase(async (db) => {
			const reply = await approvalChannelSet.run(
				context(db, { channels: [channel(CHANNEL_A, 'vc', ChannelType.GuildVoice), channel(CHANNEL_B, 'general')] }),
				{ channelId: CHANNEL_A },
			);

			expect(reply.kind).toBe('error');
			if (reply.kind !== 'error') return;
			expect(reply.code).toBe('invalid');
			expect(queries.readSettings(db).approvalChannelId).toBeNull();
		}));

	it('REST でチャンネル一覧を取得できなければ unavailable で、設定しない', () =>
		withTestDatabase(async (db) => {
			const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
			try {
				const reply = await approvalChannelSet.run(context(db, { restError: new Error('boom') }), { channelId: CHANNEL_A });

				expect(reply.kind).toBe('error');
				if (reply.kind !== 'error') return;
				expect(reply.code).toBe('unavailable');
				expect(queries.readSettings(db).approvalChannelId).toBeNull();
			} finally {
				spy.mockRestore();
			}
		}));
});

describe('pending.channel.clear', () => {
	it('通知先を削除する', () =>
		withTestDatabase(async (db) => {
			queries.setApprovalChannel(db, CHANNEL_A);

			const reply = await approvalChannelClear.run(context(db), {});

			expect(reply.kind).toBe('reply');
			expect(queries.readSettings(db).approvalChannelId).toBeNull();
		}));
});

describe('settings.autoRollover.set', () => {
	it('自動更新フラグを保存する', () =>
		withTestDatabase(async (db) => {
			const reply = await autoRolloverSet.run(context(db), { autoRollover: true });

			expect(reply.kind).toBe('reply');
			expect(queries.readSettings(db).autoRollover).toBe(true);

			await autoRolloverSet.run(context(db), { autoRollover: false });
			expect(queries.readSettings(db).autoRollover).toBe(false);
		}));
});

describe('member.roles.sync', () => {
	it('未登録メンバーは invalid で、同期を呼ばない', () =>
		withTestDatabase(async (db) => {
			const ctx = context(db);
			const syncMemberRoles = vi.fn(async () => ({ queued: 3 }));
			Object.assign(ctx.store, { getMember: async () => null, syncMemberRoles });

			const reply = await memberRolesSync.run(ctx, { user: CHANNEL_A });

			expect(reply.kind).toBe('error');
			if (reply.kind !== 'error') return;
			expect(reply.code).toBe('invalid');
			expect(syncMemberRoles).not.toHaveBeenCalled();
		}));

	it('登録済みメンバーは差分キュー件数を data でも返す', () =>
		withTestDatabase(async (db) => {
			const ctx = context(db);
			const syncMemberRoles = vi.fn(async () => ({ queued: 2 }));
			Object.assign(ctx.store, { getMember: async () => ({ discordId: CHANNEL_A }), syncMemberRoles });

			const reply = await memberRolesSync.run(ctx, { user: CHANNEL_A });

			expect(reply.kind).toBe('reply');
			if (reply.kind !== 'reply') return;
			expect(reply.data).toEqual({ user: CHANNEL_A, queued: 2 });
			expect(syncMemberRoles).toHaveBeenCalledWith(CHANNEL_A);
		}));
});

describe('member.roles.clear', () => {
	it('登録情報に残った使用しない学年の対応も削除できる', () =>
		withTestDatabase(async (db) => {
			queries.setGradeRole(db, 7, ROLE_A);

			const reply = await gradeRoleClear.run(context(db), { grade: 7 });

			expect(replyText(reply)).toContain('7年');
			expect(replyText(reply)).toContain('2 人を再同期キューに追加しました');
			expect(queries.readSettings(db).gradeRoleIds).toEqual({});
		}));
});
