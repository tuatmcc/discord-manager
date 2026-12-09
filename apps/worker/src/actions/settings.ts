import { z } from 'zod';
import { defineAction } from './registry';
import { logError } from '../errors';
import { actionRow, container, separator, text, textButton, truncate } from '../discord/components';
import type { Reply } from './types';
import { ButtonStyle } from 'discord-api-types/v10';
import { assertKnownGrade, gradeLabel } from '../agent/grade';

/**
 * 学年 -> ロールの対応づけ。
 *
 * これが未設定だと `/member roles check` は「ずれ」を判定できないので、設定手段をここに置く。
 * 個人情報は扱わない。ダッシュボードの設定画面は後追いで、まずコマンドを正とする。
 */

function reply(body: string): Reply {
	return { kind: 'reply', components: [container([text(truncate(body))]), separator()] };
}

function describeSettings(settings: { fiscalStartMonth: number; gradeRoleIds: Record<number, string> }): string {
	const grades = Object.keys(settings.gradeRoleIds)
		.map(Number)
		.sort((a, b) => a - b);
	const lines = [
		`年度開始月: ${settings.fiscalStartMonth}月`,
		grades.length === 0
			? '学年ロール: 未設定'
			: `学年ロール:\n${grades.map((grade) => `- ${gradeLabel(grade)} → <@&${settings.gradeRoleIds[grade]}>`).join('\n')}`,
	];
	return lines.join('\n');
}

export const gradeRoleShow = defineAction({
	id: 'member.roles.show',
	description: '学年ロールの対応を表示する',
	permission: 'admin',
	input: z.object({}),
	async run(ctx) {
		return reply(`**学年ロールの設定**\n${describeSettings(await ctx.ledger.getSettings())}`);
	},
});

export const gradeRoleSet = defineAction({
	id: 'member.roles.set',
	description: '学年にロールを対応づける',
	permission: 'admin',
	input: z.object({
		grade: z.coerce.number().int().min(1).max(10),
		role: z.string().regex(/^\d{17,20}$/, 'ロール ID を渡す'),
	}),
	async run(ctx, input) {
		const settings = await ctx.ledger.setGradeRole(input.grade, input.role);
		await ctx.ledger.recordAudit({
			actorId: ctx.actor.id,
			action: 'member.roles.set',
			target: String(input.grade),
			detail: { roleId: input.role },
		});
		return reply(`**${input.grade}年 → <@&${input.role}>** を設定した。\n${describeSettings(settings)}`);
	},
});

export const gradeRoleClear = defineAction({
	id: 'member.roles.clear',
	description: '学年とロールの対応を消す',
	permission: 'admin',
	input: z.object({ grade: z.coerce.number().int().min(1).max(10) }),
	async run(ctx, input) {
		const settings = await ctx.ledger.clearGradeRole(input.grade);
		await ctx.ledger.recordAudit({ actorId: ctx.actor.id, action: 'member.roles.clear', target: String(input.grade) });
		return reply(`**${input.grade}年** の対応を消した。\n${describeSettings(settings)}`);
	},
});

/** ロールのずれを実際に直す（キューに積むだけ。送信は DO の alarm が直列に行う）。 */
export const memberSyncRoles = defineAction({
	id: 'member.sync_roles',
	description: '台帳に合わせて学年ロールを付け替える',
	permission: 'admin',
	input: z.object({
		user: z
			.string()
			.regex(/^\d{17,20}$/)
			.optional(),
	}),
	async run(ctx, input) {
		const target = input.user ?? ctx.actor.id;
		const result = await ctx.ledger.syncMemberRoles(target);
		const status = await ctx.ledger.roleQueueStatus();
		const body = [
			result.queued === 0
				? `<@${target}> のロールは台帳と一致している（積んだジョブは無い）。`
				: `<@${target}> のロール差分を ${result.queued} 件キューに積んだ。順に適用する。`,
			`キュー: 待ち ${status.queued} / 完了 ${status.done} / 失敗 ${status.failed}`,
		].join('\n');
		return {
			kind: 'reply',
			components: [
				container([text(body), actionRow([textButton(`act:member.sync_roles:${target}`, 'もう一度同期', ButtonStyle.Secondary)])]),
			],
		};
	},
});

/**
 * 在籍・学年のメンテナンス。
 *
 * どちらも台帳を直したあとにロール同期を積む（学年が変わるとロールも変わるため）。
 */

export const memberLeave = defineAction({
	id: 'member.leave',
	description: '退部として台帳に記録する',
	permission: 'admin',
	input: z.object({ user: z.string().regex(/^\d{17,20}$/, 'Discord のユーザー ID を渡す') }),
	async run(ctx, input) {
		const member = await ctx.ledger.setMemberStatus(input.user, 'left');
		if (!member) return reply(`<@${input.user}> は台帳にいない。`);

		// 在籍でなくなったので学年ロールは外す（実送信はキューが直列に行う）。
		let queued = 0;
		try {
			queued = (await ctx.ledger.syncMemberRoles(input.user)).queued;
		} catch (error) {
			console.error('role sync failed after leave', { discordId: input.user, error: String(error) });
			return reply(`<@${input.user}> を退部にした。学年ロールの同期に失敗したので \`/member sync_roles\` でやり直してくれ。`);
		}
		await ctx.ledger.recordAudit({ actorId: ctx.actor.id, action: 'member.leave', target: input.user });
		return reply(
			[`<@${input.user}> を退部にした。`, queued > 0 ? `学年ロール: ${queued} 件をキューに積んだ。` : '学年ロール: 外すものは無い。'].join(
				'\n',
			),
		);
	},
});

const snowflakeId = z.string().regex(/^\d{17,20}$/, 'Discord のユーザー ID を渡す');

/**
 * 登録のリセット（入部フローのやり直し）。
 *
 * オーナーが本番で一度登録すると `/member apply` が「すでに部員」で止まって試せなくなるので、
 * 台帳・個人情報・年度履歴・承認待ち・未処理のロールジョブを消せるようにする。
 * 取り返しがつかないので、実行は承認（管理者のボタン）を挟む。
 */
export const memberReset = defineAction({
	id: 'member.reset',
	description: '登録を消して入部フローをやり直せるようにする',
	permission: 'admin',
	input: z.object({ user: snowflakeId }),
	async run(ctx, input) {
		const member = await ctx.ledger.getMember(input.user);
		const counts = await ctx.ledger.resetStats(input.user);
		if (!member && counts.pending === 0) {
			return reply(`<@${input.user}> は台帳にも承認待ちにも無い。`);
		}

		const fields = [
			{ label: '対象', value: `<@${input.user}>` },
			{
				label: '台帳',
				value: member ? `${member.displayName} / ${member.status} / ${member.grade === null ? '学年不明' : `${member.grade}年`}` : 'なし',
			},
			{ label: '個人情報', value: `${counts.profileFields} 項目` },
			{ label: '年度履歴', value: `${counts.yearRecords} 件` },
			{ label: '承認待ち', value: `${counts.pending} 件` },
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
		const settings = await ctx.ledger.getSettings();

		// 学年ロールは消す前に調べる（消した後だと台帳から学年を引けない）。
		let gradeRoleIds: string[] = [];
		try {
			const discordMember = await ctx.rest.getMember(ctx.guildId, input.user);
			const known = new Set(Object.values(settings.gradeRoleIds));
			gradeRoleIds = discordMember.roles.filter((roleId) => known.has(roleId));
		} catch (error) {
			// 404（もうサーバーに居ない）は外すロールも無いので続けてよい。
			// それ以外はロールを読めていないので、消さずに失敗として返す。
			if ((error as { status?: number }).status !== 404) {
				logError('reset: failed to read guild member', error, { discordId: input.user });
				return reply('Discord からロールを読めなかったので、リセットは実行していない。時間をおいてもう一度試してくれ。');
			}
		}

		const counts = await ctx.ledger.resetMember(input.user);

		// ロールの付け外しは reset の後（reset は未処理のロールジョブも消すため）。
		let roleJobs = 0;
		let roleFailure: string | null = null;
		if (gradeRoleIds.length > 0) {
			try {
				roleJobs = (await ctx.ledger.queueRoleRemovals(input.user, gradeRoleIds)).queued;
			} catch (error) {
				logError('reset: failed to queue grade role removals', error, { discordId: input.user });
				roleFailure = `学年ロール（${gradeRoleIds.length} 件）を外すキューに積めなかった。\`/member sync_roles\` で外してくれ。`;
			}
		}

		await ctx.ledger.recordAudit({ actorId: ctx.actor.id, action: 'member.reset', target: input.user, detail: counts });

		return reply(
			[
				`<@${input.user}> の登録を消した。`,
				`個人情報: ${counts.profileFields} 項目 / 年度履歴: ${counts.yearRecords} 件`,
				`承認待ち: ${counts.pending} 件`,
				`未処理のロールジョブ: ${counts.queuedRoles} 件`,
				roleFailure ??
					(roleJobs > 0
						? `学年ロール: ${roleJobs} 件を外すキューに積んだ（\`/member sync_roles\` で確認できる）。`
						: '学年ロール: 外すものは無い。'),
				'もう一度 `/member apply` から登録を試せる。',
			].join('\n'),
		);
	},
});

export const memberGrade = defineAction({
	id: 'member.grade',
	description: '学年を設定する（省略で学年不明に戻す）',
	permission: 'admin',
	input: z.object({
		user: z.string().regex(/^\d{17,20}$/, 'Discord のユーザー ID を渡す'),
		grade: z.coerce.number().int().min(1).max(10).optional(),
	}),
	async run(ctx, input) {
		// 旧・博士後期課程の 7〜9 は OB/OG に寄せる（学年の選択肢を 1〜6 と 10 に確定したため）。
		const grade = input.grade === undefined ? undefined : assertKnownGrade(input.grade);
		const member = await ctx.ledger.setMemberGrade(input.user, grade ?? null);
		if (!member) return reply(`<@${input.user}> は台帳にいない。`);

		let queued = 0;
		let syncFailure = false;
		try {
			queued = (await ctx.ledger.syncMemberRoles(input.user)).queued;
		} catch (error) {
			logError('role sync failed after grade change', error, { discordId: input.user });
			syncFailure = true;
		}
		await ctx.ledger.recordAudit({
			actorId: ctx.actor.id,
			action: 'member.grade',
			target: input.user,
			detail: { grade: grade ?? null },
		});
		const gradeLine = grade === undefined ? '学年を不明に戻した。' : `学年を ${gradeLabel(grade)} にした。`;
		return reply(
			[
				`<@${input.user}> の${gradeLine}`,
				`現在: ${member.grade === null ? '学年不明' : gradeLabel(member.grade)}`,
				syncFailure
					? '学年ロール: 同期に失敗した（`/member sync_roles` でやり直せる）。'
					: queued > 0
						? `学年ロール: ${queued} 件をキューに積んだ。`
						: '',
			]
				.filter(Boolean)
				.join('\n'),
		);
	},
});
