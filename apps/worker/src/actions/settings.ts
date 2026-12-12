import type { APIRole } from 'discord-api-types/v10';
import { z } from 'zod';
import { defineAction } from './registry';
import { logError } from '../discord/errors';
import { container, separator, text, truncate } from '../discord/components';
import type { ActionErrorCode, Reply } from './types';
import { assertKnownGrade, gradeLabel, isKnownGrade } from '../domain/grade';
import { knownGradeInput } from './grade-input';
import { approvalChannels } from '../discord/channels';

function reply(body: string): Reply {
	return { kind: 'reply', components: [container([text(truncate(body))]), separator()] };
}

function errorReply(code: ActionErrorCode, body: string): Reply {
	return { kind: 'error', code, components: [container([text(truncate(body))]), separator()] };
}

function gradeName(grade: number): string {
	return isKnownGrade(grade) ? gradeLabel(grade) : `${grade}年`;
}

export const gradeRoleSet = defineAction({
	id: 'member.roles.set',
	llm: true,
	description: '学年にロールを対応付ける',
	permission: 'admin',
	input: z.object({
		grade: knownGradeInput,
		roleId: z.string().regex(/^\d{17,20}$/, 'ロール ID の形式が正しくありません'),
	}),
	async run(ctx, input) {
		if (input.roleId === ctx.guildId) {
			return errorReply('invalid', '@everyone は学年ロールに割り当てられません。');
		}

		let roles: APIRole[];
		try {
			roles = await ctx.rest.getGuildRoles(ctx.guildId);
		} catch (error) {
			logError('grade role: failed to fetch guild roles', error, { guildId: ctx.guildId });
			return errorReply('unavailable', 'Discord からロール一覧を取得できませんでした。時間をおいてもう一度試してください。');
		}

		const role = roles.find((candidate) => candidate.id === input.roleId);
		if (!role) {
			return errorReply('invalid', `ロール ${input.roleId} はこのサーバーにありません（削除済みか、別のサーバーの ID です）。`);
		}
		if (role.managed) {
			return errorReply('invalid', `「${role.name}」は連携アプリが管理しているため、学年ロールにはできません。`);
		}

		const { conflictGrade } = await ctx.guildStore.setGradeRole(input.grade, input.roleId);
		if (conflictGrade !== null) {
			return errorReply('conflict', `${gradeName(conflictGrade)} はすでにこのロールを使っています。先にそちらを外してください。`);
		}
		return reply(`**${gradeLabel(input.grade)} → <@&${input.roleId}>** を設定しました。`);
	},
});

export const gradeRoleClear = defineAction({
	id: 'member.roles.clear',
	llm: true,
	description: '学年とロールの対応を削除する',
	permission: 'admin',
	input: z.object({
		grade: z.coerce.number().int().min(1).max(99),
	}),
	async run(ctx, input) {
		await ctx.guildStore.clearGradeRole(input.grade);
		return reply(`**${gradeName(input.grade)}** の対応を削除しました。`);
	},
});

export const approvalChannelSet = defineAction({
	id: 'pending.channel.set',
	llm: true,
	description: '承認待ちを送るチャンネルを設定する',
	permission: 'admin',
	input: z.object({
		channelId: z.string().regex(/^\d{17,20}$/, 'チャンネル ID の形式が正しくありません'),
	}),
	async run(ctx, input) {
		let channels;
		try {
			channels = approvalChannels(await ctx.rest.getGuildChannels(ctx.guildId));
		} catch (error) {
			logError('approval channel: failed to fetch guild channels', error, { guildId: ctx.guildId });
			return errorReply('unavailable', 'Discord からチャンネル一覧を取得できませんでした。時間をおいてもう一度試してください。');
		}

		const channel = channels.find((candidate) => candidate.id === input.channelId);
		if (!channel) {
			return errorReply('invalid', `チャンネル ${input.channelId} はこのサーバーのテキストチャンネルにありません。`);
		}

		await ctx.guildStore.setApprovalChannel(channel.id);
		return reply(`承認待ちを <#${channel.id}> に送信するようにしました。`);
	},
});

export const approvalChannelClear = defineAction({
	id: 'pending.channel.clear',
	llm: true,
	description: '承認待ちの送信先を削除する',
	permission: 'admin',
	input: z.object({}),
	async run(ctx) {
		await ctx.guildStore.setApprovalChannel(null);
		return reply('承認待ちをチャンネルに送信しないようにしました。');
	},
});

export const memberLeave = defineAction({
	id: 'member.leave',
	llm: true,
	description: '退部として記録する',
	permission: 'admin',
	input: z.object({ user: z.string().regex(/^\d{17,20}$/, 'Discord のユーザー ID の形式が正しくありません') }),
	async run(ctx, input) {
		const member = await ctx.guildStore.setMemberStatus(input.user, 'left');
		if (!member) return errorReply('invalid', `<@${input.user}> は登録されていません。`);

		let queued = 0;
		try {
			queued = (await ctx.guildStore.syncMemberRoles(input.user)).queued;
		} catch (error) {
			console.error('role sync failed after leave', { discordId: input.user, error: String(error) });
			return reply(
				`<@${input.user}> を退部にしました。学年ロールの同期に失敗したため、ダッシュボードの「全員を再同期」でやり直してください。`,
			);
		}
		return reply(
			[
				`<@${input.user}> を退部にしました。`,
				queued > 0 ? `学年ロール: ${queued} 件をキューに追加しました。` : '学年ロール: 外すものはありません。',
			].join('\n'),
		);
	},
});

const snowflakeId = z.string().regex(/^\d{17,20}$/, 'Discord のユーザー ID の形式が正しくありません');

export const memberReset = defineAction({
	id: 'member.reset',
	llm: true,
	description: '登録を削除して入部フローをやり直せるようにする',
	permission: 'admin',
	input: z.object({ user: snowflakeId }),
	async run(ctx, input) {
		const member = await ctx.guildStore.getMember(input.user);
		const counts = await ctx.guildStore.resetStats(input.user);
		if (!member && counts.pending === 0) {
			return errorReply('invalid', `<@${input.user}> は登録情報にも承認待ちにもありません。`);
		}

		const fields = [
			{ label: '対象', value: `<@${input.user}>` },
			{
				label: '登録情報',
				value: member ? `${member.displayName} / ${member.status} / ${member.grade === null ? '学年不明' : `${member.grade}年`}` : 'なし',
			},
			{ label: '個人情報', value: `${counts.profileFields} 項目` },
			{ label: '年度履歴', value: `${counts.yearRecords} 件` },
			{ label: '承認待ち', value: `${counts.pending} 件` },
			{ label: '一括進級の対象', value: `${counts.promotionTargets} 件` },
			{ label: '未処理のロール同期', value: `${counts.queuedRoles} 件` },
		];
		const summary = [
			`**登録のリセット: <@${input.user}>**`,
			...fields.map((field) => `${field.label}: ${field.value}`),
			'承認すると、これらを削除して学年ロールも外します。元に戻せません。',
		].join('\n');
		return { kind: 'pending', actionId: 'member.reset.execute', input: { user: input.user }, summary, fields };
	},
});

export const memberResetExecute = defineAction({
	id: 'member.reset.execute',
	description: '承認済みの登録リセットを実行する',
	permission: 'admin',
	input: z.object({ user: snowflakeId }),
	async run(ctx, input) {
		const settings = await ctx.guildStore.getSettings();

		let gradeRoleIds: string[] = [];
		try {
			const discordMember = await ctx.rest.getMember(ctx.guildId, input.user);
			const known = new Set(Object.values(settings.gradeRoleIds));
			gradeRoleIds = discordMember.roles.filter((roleId) => known.has(roleId));
		} catch (error) {
			// 404（すでにサーバーにいない）は外すロールもないため、続行してよい。
			if ((error as { status?: number }).status !== 404) {
				logError('reset: failed to read guild member', error, { discordId: input.user });
				return reply('Discord からロールを取得できなかったため、リセットは実行していません。時間をおいてもう一度試してください。');
			}
		}

		const counts = await ctx.guildStore.resetMember(input.user);

		let roleJobs = 0;
		let roleFailure: string | null = null;
		if (gradeRoleIds.length > 0) {
			try {
				roleJobs = (await ctx.guildStore.queueRoleRemovals(input.user, gradeRoleIds)).queued;
			} catch (error) {
				logError('reset: failed to queue grade role removals', error, { discordId: input.user });
				roleFailure = `学年ロール（${gradeRoleIds.length} 件）を外すキューに追加できませんでした。ダッシュボードの「全員を再同期」で外してください。`;
			}
		}

		await ctx.guildStore.recordAudit({ actorId: ctx.actor.id, action: 'member.reset', target: input.user, detail: counts });

		return reply(
			[
				`<@${input.user}> の登録を削除しました。`,
				`個人情報: ${counts.profileFields} 項目 / 年度履歴: ${counts.yearRecords} 件`,
				`承認待ち: ${counts.pending} 件 / 一括進級の対象: ${counts.promotionTargets} 件`,
				`未処理のロール同期: ${counts.queuedRoles} 件`,
				roleFailure ??
					(roleJobs > 0
						? `学年ロール: ${roleJobs} 件を外すキューに追加しました（ダッシュボードのロール同期で確認できます）。`
						: '学年ロール: 外すものはありません。'),
				'もう一度 `/member apply` から登録を試せます。',
			].join('\n'),
		);
	},
});

export const memberGrade = defineAction({
	id: 'member.grade',
	llm: true,
	description: '学年を設定する（省略すると学年不明に戻す）',
	permission: 'admin',
	input: z.object({
		user: z.string().regex(/^\d{17,20}$/, 'Discord のユーザー ID の形式が正しくありません'),
		grade: knownGradeInput.optional(),
	}),
	async run(ctx, input) {
		const grade = input.grade === undefined ? undefined : assertKnownGrade(input.grade);
		const member = await ctx.guildStore.setMemberGrade(input.user, grade ?? null);
		if (!member) return errorReply('invalid', `<@${input.user}> は登録されていません。`);

		let queued = 0;
		let syncFailure = false;
		try {
			queued = (await ctx.guildStore.syncMemberRoles(input.user)).queued;
		} catch (error) {
			logError('role sync failed after grade change', error, { discordId: input.user });
			syncFailure = true;
		}
		const gradeLine = grade === undefined ? '学年を不明に戻しました。' : `学年を ${gradeLabel(grade)} にしました。`;
		return reply(
			[
				`<@${input.user}> の${gradeLine}`,
				`現在: ${member.grade === null ? '学年不明' : gradeLabel(member.grade)}`,
				syncFailure
					? '学年ロール: 同期に失敗しました（ダッシュボードの「全員を再同期」でやり直せます）。'
					: queued > 0
						? `学年ロール: ${queued} 件をキューに追加しました。`
						: '',
			]
				.filter(Boolean)
				.join('\n'),
		);
	},
});
