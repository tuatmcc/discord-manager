import type { APIRole } from 'discord-api-types/v10';
import { z } from 'zod';
import { defineAction } from './registry';
import { ACTION_IDS } from './ids';
import { logError } from '../discord/errors';
import { container, separator, text, truncate } from '../discord/components';
import type { ActionErrorCode, Reply } from './types';
import { gradeLabel, storedGradeLabel } from '../domain/grade';
import { assignableGradeInput, storedGradeInput } from './grade-input';
import { approvalChannels } from '../discord/channels';

const snowflakeId = z.string().regex(/^\d{17,20}$/, 'Discord のユーザー ID の形式が正しくありません');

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

export const gradeRoleSet = defineAction({
	id: ACTION_IDS.memberRolesSet,
	description: '学年にロールを対応付ける',
	guidance:
		'学年→ロールの対応を設定する。@everyone・連携アプリ管理ロール・他学年と重複するロールは不可。その学年の在籍者を再同期し、旧ロールは外す（明示操作のため fail-safe の対象外）。' +
		'再同期は時間をおいて順番に反映され（完了はロール同期の状態で確認）。対応のない学年・学年不明者は自動同期されず、自動で剥がされることもない。',
	permission: 'admin',
	surfaces: { mcp: true },
	destructive: true,
	idempotent: true,
	input: z.object({
		grade: assignableGradeInput.describe('対応付ける学年（1〜6 と 10=OB・OG）'),
		roleId: z
			.string()
			.regex(/^\d{17,20}$/, 'ロール ID の形式が正しくありません')
			.describe('対応付ける Discord ロール ID'),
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

		let result;
		try {
			result = await ctx.store.setGradeRole(input.grade, input.roleId);
		} catch (error) {
			logError('grade role: failed to save mapping', error);
			return errorReply('unavailable', '学年ロールの設定を保存できませんでした。時間をおいてもう一度試してください。');
		}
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
					? `在籍中の${gradeLabel(input.grade)}の部員 ${result.enqueued} 人の再同期を開始しました。`
					: `在籍中の${gradeLabel(input.grade)}の部員がいないため、反映するロールはありません。`,
			].join('\n'),
			{ settings: result.settings },
		);
	},
});

export const gradeRoleClear = defineAction({
	id: ACTION_IDS.memberRolesClear,
	description: '学年とロールの対応を削除する',
	guidance:
		'学年→ロールの対応を解除する。その学年の在籍者を再同期し、旧ロールは外す。対応を外しただけでは自動同期の対象から外れるため、この明示解除が唯一の剥離経路。再同期は時間をおいて順番に反映される。',
	permission: 'admin',
	surfaces: { mcp: true },
	destructive: true,
	idempotent: true,
	input: z.object({
		grade: storedGradeInput.describe('対応を削除する学年'),
	}),
	async run(ctx, input) {
		let result;
		try {
			result = await ctx.store.clearGradeRole(input.grade);
		} catch (error) {
			logError('grade role: failed to clear mapping', error);
			return errorReply('unavailable', '学年ロールの設定を削除できませんでした。時間をおいてもう一度試してください。');
		}
		return reply(
			[
				`**${storedGradeLabel(input.grade)}** の対応を削除しました。`,
				result.enqueued > 0
					? `在籍中の${storedGradeLabel(input.grade)}の部員 ${result.enqueued} 人の再同期を開始しました。`
					: `在籍中の${storedGradeLabel(input.grade)}の部員がいないため、反映するロールはありません。`,
			].join('\n'),
			{ settings: result.settings },
		);
	},
});

export const approvalChannelSet = defineAction({
	id: ACTION_IDS.pendingChannelSet,
	description: '承認待ちを送るチャンネルを設定する',
	guidance: '承認待ち通知の送信先テキストチャンネルを設定する。送信先が無効なチャンネルはエラーになる。',
	permission: 'admin',
	surfaces: { mcp: true },
	input: z.object({
		channelId: z
			.string()
			.regex(/^\d{17,20}$/, 'チャンネル ID の形式が正しくありません')
			.describe('承認待ちを通知するテキストチャンネル ID'),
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
	id: ACTION_IDS.pendingChannelClear,
	description: '承認待ちの送信先を削除する',
	guidance: '承認待ち通知の送信先を無効にする。以後、承認待ちはチャンネルへ通知されない（ダッシュボードでは確認できる）。',
	permission: 'admin',
	surfaces: { mcp: true },
	input: z.object({}),
	async run(ctx) {
		const settings = await ctx.store.setApprovalChannel(null);
		return reply('承認待ちをチャンネルに送信しないようにしました。', { settings });
	},
});

export const autoRolloverSet = defineAction({
	id: ACTION_IDS.settingsAutoRolloverSet,
	description: '年度開始月に一括進級の承認待ちを自動作成するかどうかを設定する',
	guidance: '有効にしても進級自体は自動では行われない。年度開始月の1日に、承認待ちが作られるだけ。',
	permission: 'admin',
	surfaces: { mcp: true },
	input: z.object({ autoRollover: z.boolean().describe('年度開始月に一括進級の承認待ちを自動作成するか') }),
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

export const memberReset = defineAction({
	id: ACTION_IDS.memberReset,
	description: '登録を削除して入部フローをやり直せるようにする',
	guidance:
		'この操作自体はまだ削除しない。承認待ちを作成し、承認されると member.reset.execute が登録・個人情報・学年ロールを削除する（元に戻せない）。',
	permission: 'admin',
	surfaces: { discord: true, mcp: true },
	input: z.object({ user: snowflakeId.describe('削除する Discord ユーザー ID') }),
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
		];
		const summary = [
			`**登録の削除: <@${input.user}>**`,
			...fields.map((field) => `${field.label}: ${field.value}`),
			'承認すると登録を削除して学年ロールも外します。元に戻せません。',
		].join('\n');
		return { kind: 'pending', actionId: ACTION_IDS.memberResetExecute, input: { user: input.user }, summary, fields };
	},
});

export const memberResetExecute = defineAction({
	id: ACTION_IDS.memberResetExecute,
	description: '承認済みの登録の削除を実行する',
	guidance: '承認専用。登録・個人情報・年度履歴・承認待ち・進級対象を削除し、学年ロールを外す処理を開始する。元に戻せない。',
	permission: 'admin',
	surfaces: {},
	internal: true,
	destructive: true,
	input: z.object({ user: snowflakeId.describe('削除する Discord ユーザー ID') }),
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
				return reply('Discord からロールを取得できなかったため、登録の削除は実行していません。時間をおいてもう一度試してください。');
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
				roleFailure = `学年ロール（${gradeRoleIds.length} 件）を外す処理を開始できませんでした。ダッシュボードの部員一覧の「Discord と同期」でやり直してください。`;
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
						? `学年ロール: ${roleJobs} 件を外す処理を開始しました（ダッシュボードのロール同期で確認できます）。`
						: '学年ロール: 外すものはありません。'),
				'もう一度 `/member apply` から登録を試せます。',
			].join('\n'),
		);
	},
});

export const memberGrade = defineAction({
	id: ACTION_IDS.memberGrade,
	description: '学年を設定する（省略すると学年不明に戻す）',
	guidance:
		'学年を変更し、その人の学年ロール再同期を開始する。省略時は学年不明に戻す。学年不明化しても自動では学年ロールを剥がさない（fail-safe）。在籍者でない人も自動同期の対象外。',
	permission: 'admin',
	surfaces: { mcp: true },
	destructive: true,
	idempotent: true,
	input: z.object({
		user: snowflakeId.describe('対象の Discord ユーザー ID'),
		grade: assignableGradeInput.optional().describe('設定する学年（1〜6 と 10=OB・OG）。省略すると学年不明'),
	}),
	async run(ctx, input) {
		const member = await ctx.store.setMemberGrade(input.user, input.grade ?? null);
		if (!member) return errorReply('invalid', `<@${input.user}> は登録されていません。`);

		const gradeLabelText = member.grade === null ? '学年不明' : gradeLabel(member.grade);
		const savedText = `<@${input.user}> の学年を${gradeLabelText}に保存しました。`;
		const data = (roleSync: { queued: number; blocker: string | null } | null) => ({ member, roleSync });

		if (member.status !== 'active' || member.grade === null) {
			return reply(
				`${savedText}${member.grade === null ? '学年不明のため、学年ロールは自動で外しません。' : '在籍者ではないため、学年ロールは変更しません。'}`,
				data(null),
			);
		}

		let roleSync: Awaited<ReturnType<typeof ctx.store.syncMemberRoles>>;
		try {
			roleSync = await ctx.store.syncMemberRoles(input.user);
		} catch (error) {
			logError('role sync failed after grade change', error, { discordId: input.user });
			return errorReply(
				'unavailable',
				`${gradeLabelText}に保存しましたが、学年ロールを同期できませんでした。もう一度保存すると再試行できます。`,
				data(null),
			);
		}

		if (roleSync.blocker === 'no-mapping') {
			return errorReply('conflict', `${gradeLabelText}に保存しましたが、学年ロールが未設定です。`, data(roleSync));
		}
		if (roleSync.blocker === 'missing-role') {
			return errorReply('conflict', `${gradeLabelText}に保存しましたが、学年ロールが Discord にありません。`, data(roleSync));
		}
		if (roleSync.blocker === 'not-in-guild') {
			return errorReply('conflict', `${gradeLabelText}に保存しましたが、Discord にいないため学年ロールを変更できません。`, data(roleSync));
		}
		if (roleSync.blocker === 'unavailable') {
			return errorReply(
				'unavailable',
				`${gradeLabelText}に保存しましたが、学年ロールを同期できませんでした。もう一度保存すると再試行できます。`,
				data(roleSync),
			);
		}
		if (roleSync.blocker === 'unknown-grade') {
			return reply(`${savedText}学年不明のため、学年ロールは自動で外しません。`, data(roleSync));
		}

		return reply(`${savedText}${roleSync.queued > 0 ? '学年ロールを反映します。' : '学年ロールは変更ありません。'}`, data(roleSync));
	},
});
