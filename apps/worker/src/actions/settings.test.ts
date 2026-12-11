import type { APIRole, RESTGetAPIGuildChannelsResult } from 'discord-api-types/v10';
import { ChannelType } from 'discord-api-types/v10';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { GuildStoreApi } from '../guild-store/contract';
import * as queries from '../agent/queries';
import { migrate, type SqlDatabase } from '../agent/sql';
import { testDatabase } from '../agent/test-db';
import { plainText } from '../discord/components';
import type { DiscordRest } from '../discord/rest';
import { applyApprovalChannelClear, applyApprovalChannelSet, gradeRoleClear, gradeRoleSet } from './settings';
import type { ActionContext, ActionResult } from './types';

const GUILD_ID = '967510601578446941';
const ROLE_A = '123456789012345678';
const ROLE_B = '987654321098765432';
const CHANNEL_A = '111111111111111111';
const CHANNEL_B = '222222222222222222';

let db: SqlDatabase & { close(): void };

beforeEach(() => {
	db = testDatabase();
	migrate(db);
});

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
	options: { guildId?: string; roles?: APIRole[]; channels?: RESTGetAPIGuildChannelsResult; restError?: Error } = {},
): ActionContext {
	const setGradeRole = async (grade: number, roleId: string) => queries.setGradeRole(db, grade, roleId);
	const clearGradeRole = async (grade: number) => {
		queries.clearGradeRole(db, grade);
		return queries.readSettings(db);
	};
	const setApplyApprovalChannel = async (channelId: string | null) => {
		if (channelId === null) queries.clearSetting(db, queries.SETTINGS_KEYS.applyApprovalChannel);
		else queries.writeSetting(db, queries.SETTINGS_KEYS.applyApprovalChannel, channelId);
		return queries.readSettings(db);
	};
	const roles = options.roles ?? [role(ROLE_A), role(ROLE_B)];
	const rest = {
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
		env: {} as Env,
		guildId: options.guildId ?? 'g',
		actor: { id: 'admin', name: 'admin', isAdmin: true },
		guildStore: { setGradeRole, clearGradeRole, setApplyApprovalChannel } as unknown as GuildStoreApi,
		rest,
		approval: null,
	};
}

describe('member.roles.set', () => {
	it('ギルドに無いロールは invalid で、登録情報を書かない', async () => {
		const reply = await gradeRoleSet.run(context({ roles: [role(ROLE_B)] }), { grade: 2, roleId: ROLE_A });

		expect(reply.kind).toBe('error');
		if (reply.kind !== 'error') return;
		expect(reply.code).toBe('invalid');
		expect(replyText(reply)).toContain(ROLE_A);
		expect(replyText(reply)).toContain('このサーバーに無い');
		expect(queries.readSettings(db).gradeRoleIds).toEqual({});
	});

	it('@everyone は invalid で、登録情報を書かない', async () => {
		const reply = await gradeRoleSet.run(context({ guildId: GUILD_ID, roles: [role(GUILD_ID)] }), {
			grade: 2,
			roleId: GUILD_ID,
		});

		expect(reply.kind).toBe('error');
		if (reply.kind !== 'error') return;
		expect(reply.code).toBe('invalid');
		expect(replyText(reply)).toContain('@everyone');
		expect(queries.readSettings(db).gradeRoleIds).toEqual({});
	});

	it('@everyone は Discord 不達でも invalid（ロール一覧を取りに行かない）', async () => {
		const reply = await gradeRoleSet.run(context({ guildId: GUILD_ID, restError: new Error('boom') }), {
			grade: 2,
			roleId: GUILD_ID,
		});

		expect(reply.kind).toBe('error');
		if (reply.kind !== 'error') return;
		expect(reply.code).toBe('invalid');
		expect(replyText(reply)).toContain('@everyone');
		expect(queries.readSettings(db).gradeRoleIds).toEqual({});
	});

	it('連携アプリの managed ロールは invalid で、登録情報を書かない', async () => {
		const reply = await gradeRoleSet.run(context({ roles: [role(ROLE_A, true)] }), { grade: 2, roleId: ROLE_A });

		expect(reply.kind).toBe('error');
		if (reply.kind !== 'error') return;
		expect(reply.code).toBe('invalid');
		expect(replyText(reply)).toContain(`「role-${ROLE_A}」`);
		expect(replyText(reply)).toContain('連携アプリ');
		expect(replyText(reply)).not.toContain('<@&');
		expect(queries.readSettings(db).gradeRoleIds).toEqual({});
	});

	it('存在しないロールは ID をそのまま出し、バッククォートを使わない', async () => {
		const reply = await gradeRoleSet.run(context({ roles: [] }), { grade: 2, roleId: ROLE_A });

		expect(reply.kind).toBe('error');
		if (reply.kind !== 'error') return;
		expect(replyText(reply)).toContain(`ロール ${ROLE_A} はこのサーバーに無い`);
		expect(replyText(reply)).not.toContain('`');
	});

	it('REST でロール一覧を取れなければ unavailable で、登録情報を書かない', async () => {
		const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
		try {
			const reply = await gradeRoleSet.run(context({ restError: new Error('boom') }), { grade: 2, roleId: ROLE_A });

			expect(reply.kind).toBe('error');
			if (reply.kind !== 'error') return;
			expect(reply.code).toBe('unavailable');
			expect(replyText(reply)).toContain('時間をおいてもう一度試してくれ');
			expect(queries.readSettings(db).gradeRoleIds).toEqual({});
		} finally {
			spy.mockRestore();
		}
	});

	it('別の学年が使っているロールは conflict で、設定せず相手の学年を返す', async () => {
		await gradeRoleSet.run(context(), { grade: 2, roleId: ROLE_A });

		const reply = await gradeRoleSet.run(context(), { grade: 3, roleId: ROLE_A });

		expect(reply.kind).toBe('error');
		if (reply.kind !== 'error') return;
		expect(reply.code).toBe('conflict');
		expect(replyText(reply)).toContain('学部2年');
		expect(replyText(reply)).toContain('先にそちらを外してくれ');
		expect(queries.readSettings(db).gradeRoleIds).toEqual({ 2: ROLE_A });
	});

	it('別のロールなら設定する', async () => {
		await gradeRoleSet.run(context(), { grade: 2, roleId: ROLE_A });

		const reply = await gradeRoleSet.run(context(), { grade: 3, roleId: ROLE_B });

		expect(reply.kind).toBe('reply');
		expect(replyText(reply)).toContain('学部3年');
		expect(queries.readSettings(db).gradeRoleIds).toEqual({ 2: ROLE_A, 3: ROLE_B });
	});

	it('登録情報に残った使わない学年が相手でも、落ちずに学年7として返す', async () => {
		queries.writeSetting(db, 'grade.role.7', ROLE_A);

		const reply = await gradeRoleSet.run(context(), { grade: 2, roleId: ROLE_A });

		expect(reply.kind).toBe('error');
		if (reply.kind !== 'error') return;
		expect(reply.code).toBe('conflict');
		expect(replyText(reply)).toContain('学年7');
		expect(replyText(reply)).toContain('先にそちらを外してくれ');
		expect(queries.readSettings(db).gradeRoleIds).toEqual({ 7: ROLE_A });
	});
});

describe('member.apply.channel.set', () => {
	it('テキストチャンネルを通知先に保存する', async () => {
		const reply = await applyApprovalChannelSet.run(context({ channels: [channel(CHANNEL_A, 'general')] }), {
			channelId: CHANNEL_A,
		});

		expect(reply.kind).toBe('reply');
		expect(replyText(reply)).toContain(`<#${CHANNEL_A}>`);
		expect(queries.readSettings(db).applyApprovalChannelId).toBe(CHANNEL_A);
	});

	it('アナウンスチャンネルも通知先にできる', async () => {
		const reply = await applyApprovalChannelSet.run(context({ channels: [channel(CHANNEL_A, 'news', ChannelType.GuildAnnouncement)] }), {
			channelId: CHANNEL_A,
		});

		expect(reply.kind).toBe('reply');
		expect(queries.readSettings(db).applyApprovalChannelId).toBe(CHANNEL_A);
	});

	it('テキスト以外のチャンネルは invalid で、設定しない', async () => {
		const reply = await applyApprovalChannelSet.run(
			context({ channels: [channel(CHANNEL_A, 'vc', ChannelType.GuildVoice), channel(CHANNEL_B, 'general')] }),
			{ channelId: CHANNEL_A },
		);

		expect(reply.kind).toBe('error');
		if (reply.kind !== 'error') return;
		expect(reply.code).toBe('invalid');
		expect(queries.readSettings(db).applyApprovalChannelId).toBeNull();
	});

	it('REST でチャンネル一覧を取れなければ unavailable で、設定しない', async () => {
		const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
		try {
			const reply = await applyApprovalChannelSet.run(context({ restError: new Error('boom') }), { channelId: CHANNEL_A });

			expect(reply.kind).toBe('error');
			if (reply.kind !== 'error') return;
			expect(reply.code).toBe('unavailable');
			expect(queries.readSettings(db).applyApprovalChannelId).toBeNull();
		} finally {
			spy.mockRestore();
		}
	});
});

describe('member.apply.channel.clear', () => {
	it('通知先を消す', async () => {
		queries.writeSetting(db, queries.SETTINGS_KEYS.applyApprovalChannel, CHANNEL_A);

		const reply = await applyApprovalChannelClear.run(context(), {});

		expect(reply.kind).toBe('reply');
		expect(queries.readSettings(db).applyApprovalChannelId).toBeNull();
	});
});

describe('member.roles.clear', () => {
	it('登録情報に残った使わない学年の対応も消せる', async () => {
		queries.writeSetting(db, 'grade.role.7', ROLE_A);

		const reply = await gradeRoleClear.run(context(), { grade: 7 });

		expect(replyText(reply)).toContain('学年7');
		expect(queries.readSettings(db).gradeRoleIds).toEqual({});
	});
});
