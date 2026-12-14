import type { APIRole } from 'discord-api-types/v10';
import { z } from 'zod';
import { defineAction } from './registry';
import { logError } from '../discord/errors';
import { container, separator, text, truncate } from '../discord/components';
import type { ActionErrorCode, Reply } from './types';
import { gradeLabel, storedGradeLabel } from '../domain/grade';
import { assignableGradeInput, storedGradeInput } from './grade-input';
import { approvalChannels } from '../discord/channels';

function reply(body: string, data?: unknown): Reply {
	return data === undefined
		? { kind: 'reply', components: [container([text(truncate(body))]), separator()] }
		: { kind: 'reply', components: [container([text(truncate(body))]), separator()], data };
}

function errorReply(code: ActionErrorCode, body: string): Reply {
	return { kind: 'error', code, components: [container([text(truncate(body))]), separator()] };
}

export const gradeRoleSet = defineAction({
	id: 'member.roles.set',
	description: '学年にロールを対応付ける',
	permission: 'admin',
	input: z.object({
		grade: assignableGradeInput,
		roleId: z.string().regex(/^\d{17,20}$/, 'ロール ID の形式が正しくありません'),
	}),
	async run(ctx, input) {
		if (input.roleId === ctx.rest.guildId) {
			return errorReply('invalid', '@everyone は学年ロールに割り当てられません。');
		}

		let roles: APIRole[];
		try {
			roles = await ctx.rest.getGuildRoles();
		} catch (error) {
			logError('grade role: failed to fetch guild roles', error);
			return errorReply('unavailable', 'Discord からロール一覧を取得できませんでした。時間をおいてもう一度試してください。');
		}

		const role = roles.find((candidate) => candidate.id === input.roleId);
		if (!role) {
			return errorReply('invalid', `ロール ${input.roleId} はこのサーバーにありません（削除済みか、別のサーバーの ID です）。`);
		}
		if (role.managed) {
			return errorReply('invalid', `「${role.name}」は連携アプリが管理しているため、学年ロールにはできません。`);
		}

		const result = await ctx.store.setGradeRole(input.grade, input.roleId);
		if (result.conflictGrade !== null) {
			return errorReply(
				'conflict',
				`${storedGradeLabel(result.conflictGrade)} はすでにこのロールを使っています。先にそちらを外してください。`,
			);
		}
		return reply(
			[
				`**${gradeLabel(input.grade)} → <@&${input.roleId}>** を設定しました。`,
				result.enqueued > 0
					? `在籍中の${gradeLabel(input.grade)}の部員 ${result.enqueued} 人を再同期キューに追加しました。`
					: `在籍中の${gradeLabel(input.grade)}の部員がいないため、反映するロールはありません。`,
			].join('\n'),
			{ settings: result.settings },
		);
	},
});

export const gradeRoleClear = defineAction({
	id: 'member.roles.clear',
	description: '学年とロールの対応を削除する',
	permission: 'admin',
	input: z.object({
		grade: storedGradeInput,
	}),
	async run(ctx, input) {
		const result = await ctx.store.clearGradeRole(input.grade);
		return reply(
			[
				`**${storedGradeLabel(input.grade)}** の対応を削除しました。`,
				result.enqueued > 0
					? `在籍中の${storedGradeLabel(input.grade)}の部員 ${result.enqueued} 人を再同期キューに追加しました。`
					: `在籍中の${storedGradeLabel(input.grade)}の部員がいないため、反映するロールはありません。`,
			].join('\n'),
			{ settings: result.settings },
		);
	},
});

export const approvalChannelSet = defineAction({
	id: 'pending.channel.set',
	description: '承認待ちを送るチャンネルを設定する',
	permission: 'admin',
	input: z.object({
		channelId: z.string().regex(/^\d{17,20}$/, 'チャンネル ID の形式が正しくありません'),
	}),
	async run(ctx, input) {
		let channels;
		try {
			channels = approvalChannels(await ctx.rest.getGuildChannels());
		} catch (error) {
			logError('approval channel: failed to fetch guild channels', error);
			return errorReply('unavailable', 'Discord からチャンネル一覧を取得できませんでした。時間をおいてもう一度試してください。');
		}

		const channel = channels.find((candidate) => candidate.id === input.channelId);
		if (!channel) {
			return errorReply('invalid', `チャンネル ${input.channelId} はこのサーバーのテキストチャンネルにありません。`);
		}

		const settings = await ctx.store.setApprovalChannel(channel.id);
		return reply(`承認待ちを <#${channel.id}> に送信するようにしました。`, { settings });
	},
});

export const approvalChannelClear = defineAction({
	id: 'pending.channel.clear',
	description: '承認待ちの送信先を削除する',
	permission: 'admin',
	input: z.object({}),
	async run(ctx) {
		const settings = await ctx.store.setApprovalChannel(null);
		return reply('承認待ちをチャンネルに送信しないようにしました。', { settings });
	},
});

export const autoRolloverSet = defineAction({
	id: 'settings.autoRollover.set',
	description: '年度開始月に一括進級の承認待ちを自動作成するかどうかを設定する',
	permission: 'admin',
	input: z.object({ autoRollover: z.boolean() }),
	async run(ctx, input) {
		const settings = await ctx.store.setAutoRollover(input.autoRollover);
		return reply(
			input.autoRollover
				? '年度開始月の1日に、一括進級の承認待ちを自動で追加するようにしました。実際の進級は承認したときだけ行います。'
				: '年度開始月の1日に一括進級の承認待ちを自動で追加しないようにしました。',
			{ settings },
		);
	},
});

const snowflakeId = z.string().regex(/^\d{17,20}$/, 'Discord のユーザー ID の形式が正しくありません');

export const memberReset = defineAction({
	id: 'member.reset',
	description: '登録を削除して入部フローをやり直せるようにする',
	permission: 'admin',
	input: z.object({ user: snowflakeId }),
	async run(ctx, input) {
		const member = await ctx.store.getMember(input.user);
		const counts = await ctx.store.resetStats(input.user);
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
		const settings = await ctx.store.getSettings();

		let gradeRoleIds: string[] = [];
		try {
			const discordMember = await ctx.rest.getMember(input.user);
			const known = new Set(Object.values(settings.gradeRoleIds));
			gradeRoleIds = discordMember.roles.filter((roleId) => known.has(roleId));
		} catch (error) {
			// 404（すでにサーバーにいない）は外すロールもないため、続行してよい。
			if ((error as { status?: number }).status !== 404) {
				logError('reset: failed to read guild member', error, { discordId: input.user });
				return reply('Discord からロールを取得できなかったため、リセットは実行していません。時間をおいてもう一度試してください。');
			}
		}

		const counts = await ctx.store.resetMember(input.user);

		let roleJobs = 0;
		let roleFailure: string | null = null;
		if (gradeRoleIds.length > 0) {
			try {
				roleJobs = (await ctx.store.queueRoleRemovals(input.user, gradeRoleIds)).queued;
			} catch (error) {
				logError('reset: failed to queue grade role removals', error, { discordId: input.user });
				roleFailure = `学年ロール（${gradeRoleIds.length} 件）を外すキューに追加できませんでした。ダッシュボードの「全員を再同期」で外してください。`;
			}
		}

		await ctx.store.recordAudit({ actorId: ctx.actor.id, action: 'member.reset', target: input.user, detail: counts });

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
	description: '学年を設定する（省略すると学年不明に戻す）',
	permission: 'admin',
	input: z.object({
		user: z.string().regex(/^\d{17,20}$/, 'Discord のユーザー ID の形式が正しくありません'),
		grade: assignableGradeInput.optional(),
	}),
	async run(ctx, input) {
		const grade = input.grade;
		const member = await ctx.store.setMemberGrade(input.user, grade ?? null);
		if (!member) return errorReply('invalid', `<@${input.user}> は登録されていません。`);

		let queued = 0;
		let syncFailure = false;
		try {
			queued = (await ctx.store.syncMemberRoles(input.user)).queued;
		} catch (error) {
			logError('role sync failed after grade change', error, { discordId: input.user });
			syncFailure = true;
		}
		const gradeLine = grade === undefined ? '学年を不明に戻しました。' : `学年を ${gradeLabel(grade)} にしました。`;
		return reply(
			[
				`<@${input.user}> の${gradeLine}`,
				`現在: ${member.grade === null ? '学年不明' : storedGradeLabel(member.grade)}`,
				syncFailure
					? '学年ロール: 同期に失敗しました（ダッシュボードの「全員を再同期」でやり直せます）。'
					: queued > 0
						? `学年ロール: ${queued} 件をキューに追加しました。`
						: '',
			]
				.filter(Boolean)
				.join('\n'),
			{ member },
		);
	},
});
