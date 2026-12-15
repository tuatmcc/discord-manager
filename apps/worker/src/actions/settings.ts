import type { APIRole } from 'discord-api-types/v10';
import { z } from 'zod';
import { defineAction } from './registry';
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

function errorReply(code: ActionErrorCode, body: string): Reply {
	return { kind: 'error', code, components: [container([text(truncate(body))]), separator()] };
}

export const gradeRoleSet = defineAction({
	id: 'member.roles.set',
	description: '学年にロールを対応付ける',
	guidance:
		'学年→ロールの対応を設定する。@everyone・連携アプリ管理ロール・他学年と重複するロールは不可。その学年の在籍者を再同期キューへ積み、旧ロールは明示的に解除キューへ積む（明示操作のため fail-safe の対象外）。' +
		'キュー投入は非同期で、実際の付与・解除は順次処理される（完了はロール同期キューで確認）。対応のない学年・学年不明者は自動同期されず、自動で剥がされることもない。',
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
	guidance:
		'学年→ロールの対応を解除する。その学年の在籍者を再同期キューへ積み、旧ロールは明示的に解除キューへ積む。対応を外しただけでは自動同期の対象から外れるため、この明示解除が唯一の剥離経路。キュー投入は非同期。',
	permission: 'admin',
	surfaces: { mcp: true },
	destructive: true,
	idempotent: true,
	input: z.object({
		grade: storedGradeInput.describe('対応を削除する学年'),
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

export const memberRolesSync = defineAction({
	id: 'member.roles.sync',
	description: '1人の学年ロールを登録情報に合わせて再同期する',
	guidance:
		'対象1人の現在のロールを Discord から読み直し、期待ロールとの差分だけを同期キューへ積む。判定できない人（学年不明・非在籍・対応なし・対応先削除済み）は何も積まない。' +
		'キュー投入は非同期（1件ずつ順次処理、レート制限回避のため間隔が空く）。付与・解除の完了はロール同期キューで確認でき、失敗（権限不足・ロール削除等）はキューに failed として残る。',
	permission: 'admin',
	surfaces: { mcp: true },
	destructive: true,
	idempotent: true,
	input: z.object({
		user: snowflakeId.describe('再同期する Discord ユーザー ID'),
	}),
	async run(ctx, input) {
		const member = await ctx.store.getMember(input.user);
		if (!member) return errorReply('invalid', `<@${input.user}> は登録されていません。`);
		const result = await ctx.store.syncMemberRoles(input.user);
		return reply(
			result.queued > 0
				? `<@${input.user}> の学年ロール差分 ${result.queued} 件をキューに追加しました（非同期で処理されます）。`
				: `<@${input.user}> はキューに追加する差分がありません（同期済みか、判定できない状態です）。`,
			{ user: input.user, queued: result.queued },
		);
	},
});

export const memberRolesSyncAll = defineAction({
	id: 'member.roles.syncAll',
	description: '全員の学年ロール再同期をキューに追加する',
	guidance:
		'全登録者を再同期キューへ積む。一括修復用で、処理は1人ずつ順次・非同期に行われる。判定できない学年ロール差分は積まれない（fail-safe）。対応設定の保存時は影響する学年だけ自動で積まれるため、通常はこの一括操作は不要。',
	permission: 'admin',
	surfaces: { mcp: true },
	destructive: true,
	idempotent: true,
	input: z.object({}),
	async run(ctx) {
		const result = await ctx.store.enqueueRoleResync();
		return reply(`${result.enqueued} 人を再同期キューに追加しました（非同期で順に処理されます）。`, { enqueued: result.enqueued });
	},
});

export const approvalChannelSet = defineAction({
	id: 'pending.channel.set',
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
	id: 'pending.channel.clear',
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
	id: 'settings.autoRollover.set',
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
	id: 'member.reset',
	description: '登録を削除して入部フローをやり直せるようにする',
	guidance:
		'この操作自体はまだ削除しない。承認待ちを作成し、承認されると member.reset.execute が登録・個人情報・学年ロールを削除する（元に戻せない）。',
	permission: 'admin',
	surfaces: { discord: true, mcp: true },
	input: z.object({ user: snowflakeId.describe('リセットする Discord ユーザー ID') }),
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
			`**登録のリセット: <@${input.user}>**`,
			...fields.map((field) => `${field.label}: ${field.value}`),
			'承認すると登録を削除して学年ロールも外します。元に戻せません。',
		].join('\n');
		return { kind: 'pending', actionId: 'member.reset.execute', input: { user: input.user }, summary, fields };
	},
});

export const memberResetExecute = defineAction({
	id: 'member.reset.execute',
	description: '承認済みの登録リセットを実行する',
	guidance: '承認専用。登録・個人情報・年度履歴・承認待ち・進級対象を削除し、学年ロールを外すキューを積む。元に戻せない。',
	permission: 'admin',
	surfaces: {},
	internal: true,
	destructive: true,
	input: z.object({ user: snowflakeId.describe('リセットする Discord ユーザー ID') }),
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
	guidance:
		'学年を変更し、その人の学年ロール再同期をキューに積む。省略時は学年不明に戻す。学年不明化しても自動では学年ロールを剥がさない（fail-safe）。在籍者でない人も自動同期の対象外。',
	permission: 'admin',
	surfaces: { mcp: true },
	destructive: true,
	idempotent: true,
	input: z.object({
		user: snowflakeId.describe('対象の Discord ユーザー ID'),
		grade: assignableGradeInput.optional().describe('設定する学年（1〜6 と 10=OB・OG）。省略すると学年不明'),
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
						: grade === undefined
							? '学年ロール: 学年不明では自動同期しません（既存の学年ロールは自動では外しません）。'
							: '学年ロール: キューに追加する差分はありません（同期済みか、対応なし・対応先削除済み・非在籍のため判定できず未投入の可能性があります）。',
			]
				.filter(Boolean)
				.join('\n'),
			{ member },
		);
	},
});
