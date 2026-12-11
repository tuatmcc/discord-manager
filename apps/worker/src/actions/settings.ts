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
	return isKnownGrade(grade) ? gradeLabel(grade) : `学年${grade}`;
}

export const gradeRoleSet = defineAction({
	id: 'member.roles.set',
	llm: true,
	description: '学年にロールを対応づける',
	permission: 'admin',
	input: z.object({
		grade: knownGradeInput,
		roleId: z.string().regex(/^\d{17,20}$/, 'ロール ID を渡す'),
	}),
	async run(ctx, input) {
		if (input.roleId === ctx.guildId) {
			return errorReply('invalid', '@everyone は学年ロールに割り当てられない。');
		}

		let roles: APIRole[];
		try {
			roles = await ctx.rest.getGuildRoles(ctx.guildId);
		} catch (error) {
			logError('grade role: failed to fetch guild roles', error, { guildId: ctx.guildId });
			return errorReply('unavailable', 'Discord からロール一覧を取れなかった。時間をおいてもう一度試してくれ。');
		}

		const role = roles.find((candidate) => candidate.id === input.roleId);
		if (!role) {
			return errorReply('invalid', `ロール ${input.roleId} はこのサーバーに無い（削除済みか、別のサーバーの ID）。`);
		}
		if (role.managed) {
			return errorReply('invalid', `「${role.name}」は連携アプリが管理しているので、学年ロールにはできない。`);
		}

		const { conflictGrade } = await ctx.guildStore.setGradeRole(input.grade, input.roleId);
		if (conflictGrade !== null) {
			return errorReply('conflict', `${gradeName(conflictGrade)} はすでにこのロールを使っている。先にそちらを外してくれ。`);
		}
		return reply(`**${gradeLabel(input.grade)} → <@&${input.roleId}>** を設定した。`);
	},
});

export const gradeRoleClear = defineAction({
	id: 'member.roles.clear',
	llm: true,
	description: '学年とロールの対応を消す',
	permission: 'admin',
	input: z.object({
		grade: z.coerce.number().int().min(1).max(99),
	}),
	async run(ctx, input) {
		await ctx.guildStore.clearGradeRole(input.grade);
		return reply(`**${gradeName(input.grade)}** の対応を消した。`);
	},
});

export const applyApprovalChannelSet = defineAction({
	id: 'member.apply.channel.set',
	llm: true,
	description: '入部申請の承認依頼を送るチャンネルを設定する',
	permission: 'admin',
	input: z.object({
		channelId: z.string().regex(/^\d{17,20}$/, 'チャンネル ID を渡す'),
	}),
	async run(ctx, input) {
		let channels;
		try {
			channels = approvalChannels(await ctx.rest.getGuildChannels(ctx.guildId));
		} catch (error) {
			logError('apply approval channel: failed to fetch guild channels', error, { guildId: ctx.guildId });
			return errorReply('unavailable', 'Discord からチャンネル一覧を取れなかった。時間をおいてもう一度試してくれ。');
		}

		const channel = channels.find((candidate) => candidate.id === input.channelId);
		if (!channel) {
			return errorReply('invalid', `チャンネル ${input.channelId} はこのサーバーのテキストチャンネルに無い。`);
		}

		await ctx.guildStore.setApplyApprovalChannel(channel.id);
		return reply(`入部申請の承認依頼を <#${channel.id}> に送るようにした。`);
	},
});

export const applyApprovalChannelClear = defineAction({
	id: 'member.apply.channel.clear',
	llm: true,
	description: '入部申請の承認依頼の送信先を消す',
	permission: 'admin',
	input: z.object({}),
	async run(ctx) {
		await ctx.guildStore.setApplyApprovalChannel(null);
		return reply('入部申請の承認依頼をチャンネルに送らないようにした。');
	},
});

export const memberLeave = defineAction({
	id: 'member.leave',
	llm: true,
	description: '退部として記録する',
	permission: 'admin',
	input: z.object({ user: z.string().regex(/^\d{17,20}$/, 'Discord のユーザー ID を渡す') }),
	async run(ctx, input) {
		const member = await ctx.guildStore.setMemberStatus(input.user, 'left');
		if (!member) return errorReply('invalid', `<@${input.user}> は登録されていない。`);

		let queued = 0;
		try {
			queued = (await ctx.guildStore.syncMemberRoles(input.user)).queued;
		} catch (error) {
			console.error('role sync failed after leave', { discordId: input.user, error: String(error) });
			return reply(`<@${input.user}> を退部にした。学年ロールの同期に失敗したので、ダッシュボードの「全員を再同期」でやり直してくれ。`);
		}
		return reply(
			[`<@${input.user}> を退部にした。`, queued > 0 ? `学年ロール: ${queued} 件をキューに積んだ。` : '学年ロール: 外すものは無い。'].join(
				'\n',
			),
		);
	},
});

const snowflakeId = z.string().regex(/^\d{17,20}$/, 'Discord のユーザー ID を渡す');

export const memberReset = defineAction({
	id: 'member.reset',
	llm: true,
	description: '登録を消して入部フローをやり直せるようにする',
	permission: 'admin',
	input: z.object({ user: snowflakeId }),
	async run(ctx, input) {
		const member = await ctx.guildStore.getMember(input.user);
		const counts = await ctx.guildStore.resetStats(input.user);
		if (!member && counts.pending === 0) {
			return errorReply('invalid', `<@${input.user}> は登録情報にも承認待ちにも無い。`);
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
			{ label: '進級確認の対象', value: `${counts.promotionTargets} 件` },
			{ label: '未処理のロールジョブ', value: `${counts.queuedRoles} 件` },
		];
		const summary = [
			`**登録のリセット: <@${input.user}>**`,
			...fields.map((field) => `${field.label}: ${field.value}`),
			'承認すると、これらを消して学年ロールも外す。元に戻せない。',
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
			// 404（もうサーバーに居ない）は外すロールも無いので続けてよい。
			if ((error as { status?: number }).status !== 404) {
				logError('reset: failed to read guild member', error, { discordId: input.user });
				return reply('Discord からロールを読めなかったので、リセットは実行していない。時間をおいてもう一度試してくれ。');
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
				roleFailure = `学年ロール（${gradeRoleIds.length} 件）を外すキューに積めなかった。ダッシュボードの「全員を再同期」で外してくれ。`;
			}
		}

		await ctx.guildStore.recordAudit({ actorId: ctx.actor.id, action: 'member.reset', target: input.user, detail: counts });

		return reply(
			[
				`<@${input.user}> の登録を消した。`,
				`個人情報: ${counts.profileFields} 項目 / 年度履歴: ${counts.yearRecords} 件`,
				`承認待ち: ${counts.pending} 件 / 進級確認の対象: ${counts.promotionTargets} 件`,
				`未処理のロールジョブ: ${counts.queuedRoles} 件`,
				roleFailure ??
					(roleJobs > 0
						? `学年ロール: ${roleJobs} 件を外すキューに積んだ（ダッシュボードのロール同期で確認できる）。`
						: '学年ロール: 外すものは無い。'),
				'もう一度 `/member apply` から登録を試せる。',
			].join('\n'),
		);
	},
});

export const memberGrade = defineAction({
	id: 'member.grade',
	llm: true,
	description: '学年を設定する（省略で学年不明に戻す）',
	permission: 'admin',
	input: z.object({
		user: z.string().regex(/^\d{17,20}$/, 'Discord のユーザー ID を渡す'),
		grade: knownGradeInput.optional(),
	}),
	async run(ctx, input) {
		const grade = input.grade === undefined ? undefined : assertKnownGrade(input.grade);
		const member = await ctx.guildStore.setMemberGrade(input.user, grade ?? null);
		if (!member) return errorReply('invalid', `<@${input.user}> は登録されていない。`);

		let queued = 0;
		let syncFailure = false;
		try {
			queued = (await ctx.guildStore.syncMemberRoles(input.user)).queued;
		} catch (error) {
			logError('role sync failed after grade change', error, { discordId: input.user });
			syncFailure = true;
		}
		const gradeLine = grade === undefined ? '学年を不明に戻した。' : `学年を ${gradeLabel(grade)} にした。`;
		return reply(
			[
				`<@${input.user}> の${gradeLine}`,
				`現在: ${member.grade === null ? '学年不明' : gradeLabel(member.grade)}`,
				syncFailure
					? '学年ロール: 同期に失敗した（ダッシュボードの「全員を再同期」でやり直せる）。'
					: queued > 0
						? `学年ロール: ${queued} 件をキューに積んだ。`
						: '',
			]
				.filter(Boolean)
				.join('\n'),
		);
	},
});
