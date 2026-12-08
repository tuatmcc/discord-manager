import { z } from 'zod';
import { defineAction } from './registry';
import { actionRow, container, separator, text, textButton, truncate } from '../discord/components';
import type { Reply } from './types';
import { ButtonStyle } from 'discord-api-types/v10';

/**
 * 学年 -> ロールの対応づけ。
 *
 * これが未設定だと `/member roles check` は「ずれ」を判定できないので、設定手段をここに置く。
 * 個人情報は扱わない。ダッシュボードの設定画面は後追いで、まずコマンドを正とする。
 */

function reply(body: string): Reply {
	return { kind: 'reply', components: [container([text(truncate(body))]), separator()] };
}

function describeSettings(settings: { maxGrade: number; fiscalStartMonth: number; gradeRoleIds: Record<number, string> }): string {
	const grades = Object.keys(settings.gradeRoleIds)
		.map(Number)
		.sort((a, b) => a - b);
	const lines = [
		`年度開始月: ${settings.fiscalStartMonth}月 / 学年上限: ${settings.maxGrade}`,
		grades.length === 0
			? '学年ロール: 未設定'
			: `学年ロール:\n${grades.map((grade) => `- ${grade}年 → <@&${settings.gradeRoleIds[grade]}>`).join('\n')}`,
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
