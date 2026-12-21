import { z } from 'zod';
import { container, separator, text, truncate } from '../discord/components';
import { logError } from '../discord/errors';
import type { BlockedRole } from '../domain/role-catalog';
import type { RoleOp } from '../domain/role-job';
import { ACTION_IDS } from './ids';
import { defineAction } from './registry';
import type { ActionContext, ActionErrorCode, Reply } from './types';

const snowflakeId = z.string().regex(/^\d{17,20}$/, 'Discord の ID の形式が正しくありません');

const roleOpInput = z.object({
	user: snowflakeId.describe('対象の Discord ユーザー ID'),
	roleId: snowflakeId.describe('付与または解除する Discord ロール ID'),
});

function reply(body: string, data?: unknown): Reply {
	return data === undefined
		? { kind: 'reply', components: [container([text(truncate(body))]), separator()] }
		: { kind: 'reply', components: [container([text(truncate(body))]), separator()], data };
}

function errorReply(code: ActionErrorCode, body: string, data?: unknown): Reply {
	return data === undefined
		? { kind: 'error', code, components: [container([text(truncate(body))]), separator()] }
		: { kind: 'error', code, components: [container([text(truncate(body))]), separator()], data };
}

function blockedRoleMessage(role: BlockedRole | undefined, roleId: string, verb: string): string {
	if (!role) return `ロール ${roleId} はこのサーバーにありません（削除済みか、別のサーバーの ID です）。`;
	switch (role.reason) {
		case 'everyone':
			return `@everyone は${verb}できません。`;
		case 'managed':
			return `「${role.name}」は連携アプリが管理しているため${verb}できません。`;
		case 'above-bot':
			return `「${role.name}」は bot の最高位ロール以上にあるため${verb}できません。`;
	}
}

export const roleList = defineAction({
	id: ACTION_IDS.roleList,
	description: '割り当て可能な Discord ロール一覧を表示する',
	guidance:
		'読み取り専用。@everyone・連携アプリ管理ロール・bot の最高位以上のロールを除いた、割り当て可能なロールを強い順で返す。' +
		'Discord のロール一覧と bot のロールは最大60秒キャッシュする。結果は data.roles でも返る。',
	permission: 'admin',
	surfaces: {},
	readOnly: true,
	input: z.object({}),
	async run(ctx) {
		let catalog;
		try {
			catalog = await ctx.store.getGuildRoleCatalog();
		} catch (error) {
			logError('role list: failed to fetch guild roles', error);
			return errorReply('unavailable', 'Discord からロール一覧を取得できませんでした。時間をおいてもう一度試してください。');
		}
		const data = { roles: catalog.assignable };
		if (catalog.assignable.length === 0) return reply('割り当て可能なロールはありません。', data);
		const body = [
			`**割り当て可能なロール ${catalog.assignable.length} 件**`,
			...catalog.assignable.map((role) => `- <@&${role.id}> ${role.name}`),
		].join('\n');
		return reply(body, data);
	},
});

export const memberRoleList = defineAction({
	id: ACTION_IDS.memberRoleList,
	description: 'メンバーの現在のロールと反映待ちを表示する',
	guidance:
		'読み取り専用。Discord の現在のロールは都度取得し、保存しない。ロールキューに積まれた反映待ちの付与・解除も返す。' +
		'結果は data（user / roles / pending）でも返る。',
	permission: 'admin',
	surfaces: {},
	readOnly: true,
	input: z.object({ user: snowflakeId.describe('対象の Discord ユーザー ID') }),
	async run(ctx, input) {
		if ((await ctx.store.getMember(input.user)) === null) {
			return errorReply('invalid', `<@${input.user}> は登録されていません。`);
		}

		let discordMember;
		try {
			discordMember = await ctx.rest.getMember(input.user);
		} catch (error) {
			if ((error as { status?: number }).status === 404) {
				return errorReply('invalid', `<@${input.user}> は Discord サーバーにいません。`);
			}
			logError('member role list: failed to fetch member', error, { discordId: input.user });
			return errorReply('unavailable', 'Discord からメンバーのロールを取得できませんでした。時間をおいてもう一度試してください。');
		}

		const jobs = await ctx.store.listRoleJobs({ discordId: input.user, states: ['queued'], limit: 100 });
		const pending = jobs.map((job) => ({ roleId: job.roleId, op: job.op }));
		const data = { user: input.user, roles: discordMember.roles, pending };
		const lines = [`**<@${input.user}> の現在のロール**`];
		if (discordMember.roles.length === 0) lines.push('- なし');
		else for (const roleId of discordMember.roles) lines.push(`- <@&${roleId}>`);
		if (pending.length > 0) {
			lines.push('', '**反映待ち**');
			for (const job of pending) lines.push(`- ${job.op === 'add' ? '付与' : '解除'} <@&${job.roleId}>`);
		}
		return reply(lines.join('\n'), data);
	},
});

async function changeMemberRole(ctx: ActionContext, input: { user: string; roleId: string }, op: RoleOp): Promise<Reply> {
	const verb = op === 'add' ? '付与' : '解除';
	if (input.roleId === ctx.rest.guildId) {
		return errorReply('invalid', `@everyone は${verb}できません。`);
	}
	if ((await ctx.store.getMember(input.user)) === null) {
		return errorReply('invalid', `<@${input.user}> は登録されていません。`);
	}

	let catalog;
	try {
		catalog = await ctx.store.getGuildRoleCatalog();
	} catch (error) {
		logError('member role change: failed to fetch guild roles', error, { roleId: input.roleId });
		return errorReply('unavailable', 'Discord からロール一覧を取得できませんでした。時間をおいてもう一度試してください。');
	}
	if (!catalog.assignable.some((role) => role.id === input.roleId)) {
		const blocked = catalog.blocked.find((role) => role.id === input.roleId);
		return errorReply('invalid', blockedRoleMessage(blocked, input.roleId, verb));
	}

	let result;
	try {
		result = await ctx.store.enqueueRoleOp({ discordId: input.user, roleId: input.roleId, op });
	} catch (error) {
		logError('member role change: failed to enqueue', error, { discordId: input.user, roleId: input.roleId });
		return errorReply('unavailable', 'ロールの変更を予約できませんでした。時間をおいてもう一度試してください。');
	}

	const data = { user: input.user, roleId: input.roleId, op, queued: result.queued };
	const target = `<@${input.user}> への <@&${input.roleId}> の${verb}`;
	return reply(result.queued ? `${target}を予約しました。Discord への反映は順番に実行されます。` : `${target}はすでに反映待ちです。`, data);
}

export const memberRoleGrant = defineAction({
	id: ACTION_IDS.memberRoleGrant,
	description: 'メンバーに Discord ロールを付与する',
	guidance:
		'単発のロール付与。登録済みのメンバーと、割り当て可能なロール（@everyone・連携アプリ管理・bot の最高位以上を除く）だけを対象にする。' +
		'Discord への反映は既存のロールキューに積まれ、順番に実行される（完了は待たない）。' +
		'同じ付与が反映待ちなら何もしない。同じメンバー・ロールの解除が反映待ちなら取り消して付与に置き換える。',
	permission: 'admin',
	surfaces: {},
	idempotent: true,
	input: roleOpInput,
	async run(ctx, input) {
		return changeMemberRole(ctx, input, 'add');
	},
});

export const memberRoleBulkGrant = defineAction({
	id: ACTION_IDS.memberRoleBulkGrant,
	description: '複数のメンバーに同じ Discord ロールを一括付与する',
	guidance:
		'登録済みのメンバーと、割り当て可能なロール（@everyone・連携アプリ管理・bot の最高位以上を除く）だけを対象にする。' +
		'登録されていないユーザーが1人でも含まれる場合は何も予約しない。' +
		'Discord への反映は既存のロールキューに積まれ、順番に実行される（完了は待たない）。' +
		'すでに同じ付与が反映待ちのメンバーはそのままにし、解除が反映待ちなら取り消して付与に置き換える。' +
		'結果は data.results でメンバーごとに返る。',
	permission: 'admin',
	surfaces: {},
	idempotent: true,
	input: z.object({
		roleId: snowflakeId.describe('付与する Discord ロール ID'),
		users: z.array(snowflakeId).min(1).describe('対象の Discord ユーザー ID の一覧'),
	}),
	async run(ctx, input) {
		if (input.roleId === ctx.rest.guildId) {
			return errorReply('invalid', '@everyone は付与できません。');
		}

		const users = [...new Set(input.users)];
		const unregistered: string[] = [];
		for (const user of users) {
			if ((await ctx.store.getMember(user)) === null) unregistered.push(user);
		}
		if (unregistered.length > 0) {
			return errorReply('invalid', `${unregistered.map((user) => `<@${user}>`).join('、')} は登録されていません。`);
		}

		let catalog;
		try {
			catalog = await ctx.store.getGuildRoleCatalog();
		} catch (error) {
			logError('member role bulk grant: failed to fetch guild roles', error, { roleId: input.roleId });
			return errorReply('unavailable', 'Discord からロール一覧を取得できませんでした。時間をおいてもう一度試してください。');
		}
		if (!catalog.assignable.some((role) => role.id === input.roleId)) {
			const blocked = catalog.blocked.find((role) => role.id === input.roleId);
			return errorReply('invalid', blockedRoleMessage(blocked, input.roleId, '付与'));
		}

		const results: { user: string; queued: boolean }[] = [];
		for (const user of users) {
			try {
				const result = await ctx.store.enqueueRoleOp({ discordId: user, roleId: input.roleId, op: 'add' });
				results.push({ user, queued: result.queued });
			} catch (error) {
				logError('member role bulk grant: failed to enqueue', error, { discordId: user, roleId: input.roleId });
				return errorReply('unavailable', 'ロールの変更を予約できませんでした。時間をおいてもう一度試してください。');
			}
		}

		const data = { roleId: input.roleId, results };
		const queuedCount = results.filter((result) => result.queued).length;
		const pendingCount = results.length - queuedCount;
		const roleMention = `<@&${input.roleId}>`;
		if (queuedCount === 0) {
			return reply(`${roleMention} は対象の ${results.length} 人全員ですでに反映待ちです。`, data);
		}
		const pendingNote = pendingCount > 0 ? `、すでに反映待ち ${pendingCount} 人` : '';
		return reply(
			`${roleMention} を ${results.length} 人に付与する予約をしました（新規 ${queuedCount} 人${pendingNote}）。Discord への反映は順番に実行されます。`,
			data,
		);
	},
});

export const memberRoleRevoke = defineAction({
	id: ACTION_IDS.memberRoleRevoke,
	description: 'メンバーから Discord ロールを解除する',
	guidance:
		'単発のロール解除。登録済みのメンバーと、操作可能なロール（@everyone・連携アプリ管理・bot の最高位以上を除く）だけを対象にする。' +
		'Discord への反映は既存のロールキューに積まれ、順番に実行される（完了は待たない）。' +
		'同じ解除が反映待ちなら何もしない。同じメンバー・ロールの付与が反映待ちなら取り消して解除に置き換える。',
	permission: 'admin',
	surfaces: {},
	destructive: true,
	idempotent: true,
	input: roleOpInput,
	async run(ctx, input) {
		return changeMemberRole(ctx, input, 'remove');
	},
});
