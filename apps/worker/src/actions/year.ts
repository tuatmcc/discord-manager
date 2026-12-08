import { z } from 'zod';
import { defineAction } from './registry';
import { container, separator, text, truncate } from '../discord/components';
import type { Reply } from './types';
import { describeRolloverPlan, planRollover } from '../agent/rollover';
import { fiscalYearOf } from '../agent/grade';

function reply(body: string): Reply {
	return { kind: 'reply', components: [container([text(body)])] };
}

export const yearSnapshot = defineAction({
	id: 'year.snapshot',
	description: '今年度の学年を履歴に記録する',
	permission: 'admin',
	input: z.object({ fiscal_year: z.coerce.number().int().min(2000).max(2100).optional() }),
	async run(ctx, input) {
		const result = await ctx.ledger.snapshotYear(input.fiscal_year);
		return reply(`**${result.fiscalYear}年度**のスナップショットを記録した（${result.count} 件）。`);
	},
});

export const yearRollover = defineAction({
	id: 'year.rollover',
	description: '翌年度の学年更新を試算する（dry-run）',
	permission: 'admin',
	input: z.object({ fiscal_year: z.coerce.number().int().min(2000).max(2100).optional() }),
	async run(ctx, input) {
		const settings = await ctx.ledger.getSettings();
		const targetYear = input.fiscal_year ?? fiscalYearOf(new Date(), settings.fiscalStartMonth) + 1;
		const plan = planRollover(await ctx.ledger.listMembers(), settings, targetYear);
		const body = [describeRolloverPlan(plan, settings.maxGrade), '', 'この内容で適用するには承認が要る。'].join('\n');
		return {
			kind: 'pending',
			actionId: 'year.rollover.apply',
			input: { fiscal_year: targetYear },
			summary: truncate(body),
		};
	},
});

export const yearRolloverApply = defineAction({
	id: 'year.rollover.apply',
	description: '学年更新を適用する（承認後のみ）',
	permission: 'admin',
	input: z.object({ fiscal_year: z.coerce.number().int().min(2000).max(2100) }),
	async run(ctx, input) {
		const result = await ctx.ledger.applyRollover(input.fiscal_year);
		const body = [
			`**${result.targetYear}年度の学年更新を適用した**`,
			`- 在籍継続: ${result.promoted} 名`,
			`- 卒業: ${result.graduated} 名`,
			result.unknown > 0 ? `- 学年不明で据え置き: ${result.unknown} 名` : '',
			`- 学年ロールの付け替え: ${result.queuedRoles} 件をキューに積んだ（${ctx.approval ? `承認: <@${ctx.approval.approvedBy}>` : '直接実行'}）`,
		]
			.filter(Boolean)
			.join('\n');
		return { kind: 'reply', components: [container([text(truncate(body))]), separator()] };
	},
});
