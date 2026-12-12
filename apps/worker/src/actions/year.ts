import { z } from 'zod';
import { defineAction } from './registry';
import { container, separator, text } from '../discord/components';
import type { PendingField } from '../domain/types';
import type { ActionErrorCode, Reply } from './types';
import { gradeLabel, promotionFiscalYearOf } from '../domain/grade';
import { formatJst, isPromotionTarget, nextPromotionGrade, PROMOTION_DEADLINE_MS } from '../domain/promotion';

function reply(body: string): Reply {
	return { kind: 'reply', components: [container([text(body)]), separator()] };
}

function errorReply(code: ActionErrorCode, body: string): Reply {
	return { kind: 'error', code, components: [container([text(body)]), separator()] };
}

const fiscalYearInput = z.object({ fiscal_year: z.coerce.number().int().min(2000).max(2100).optional() });

export const yearSnapshot = defineAction({
	id: 'year.snapshot',
	llm: true,
	description: '今年度の学年を履歴に記録する',
	permission: 'admin',
	input: fiscalYearInput,
	async run(ctx, input) {
		const result = await ctx.guildStore.snapshotYear(input.fiscal_year);
		return reply(`**${result.fiscalYear}年度**のスナップショットを記録した（${result.count} 件）。`);
	},
});

export const yearRollover = defineAction({
	id: 'year.rollover',
	llm: true,
	description: '一括進級のプレビューを承認待ちに積む',
	permission: 'admin',
	input: fiscalYearInput,
	async run(ctx, input) {
		const settings = await ctx.guildStore.getSettings();
		const fiscalYear = input.fiscal_year ?? promotionFiscalYearOf(new Date(), settings.fiscalStartMonth);

		const open = await ctx.guildStore.getOpenPromotionCampaign();
		if (open) {
			return errorReply(
				'conflict',
				`**${open.fiscalYear}年度の一括進級が実行中**（受付 ${formatJst(open.deadlineAt)} まで）。\n終わるまで新しく始められない。`,
			);
		}
		const existing = await ctx.guildStore.getPromotionCampaign(fiscalYear);
		if (existing) {
			return errorReply(
				'conflict',
				`**${fiscalYear}年度の一括進級は実行済み**（${existing.closedAt === null ? '実行中' : `終了 ${formatJst(existing.closedAt)}`}）。\n二重に進級させないため、やり直すときはダッシュボードの部員詳細で学年を直してくれ。`,
			);
		}

		const targets = (await ctx.guildStore.listMembers({ status: 'active' })).filter((member) => isPromotionTarget(member.grade));
		if (targets.length === 0) {
			return errorReply('invalid', '対象者が居ない（学部1〜修士2の在籍者が対象。OB/OG と学年不明は対象外）。');
		}

		const transitions = new Map<string, number>();
		for (const member of targets) {
			if (member.grade === null) continue;
			const to = nextPromotionGrade(member.grade);
			if (to === null) continue;
			const label = `${gradeLabel(member.grade)} → ${gradeLabel(to)}`;
			transitions.set(label, (transitions.get(label) ?? 0) + 1);
		}

		const fields: PendingField[] = [
			{ label: '対象年度', value: `${fiscalYear}年度` },
			{ label: '対象者', value: `${targets.length} 名（学部1〜修士2の在籍者）` },
			{ label: '進める学年', value: [...transitions].map(([label, count]) => `${label}: ${count} 名`).join(' / '), emphasis: true },
			{ label: '更新の受付', value: '承認から2週間' },
			{ label: 'DM', value: '学年を進めた人に順次送る（更新リンク付き）' },
			{ label: 'DM を送れない人', value: '管理者の承認待ちに積む' },
		];
		const summary = [
			`**${fiscalYear}年度の一括進級**`,
			...fields.map((field) => `${field.label}: ${field.value}`),
			'承認すると対象者の学年を先に進め、変更者へ DM で報告する。',
		].join('\n');
		return {
			kind: 'pending',
			actionId: 'year.rollover.start',
			input: { fiscal_year: fiscalYear },
			summary,
			fields,
		};
	},
});

export const yearRolloverStart = defineAction({
	id: 'year.rollover.start',
	description: '承認済みの一括進級を適用し、変更者への DM を積む',
	permission: 'admin',
	background: true,
	input: z.object({ fiscal_year: z.coerce.number().int().min(2000).max(2100) }),
	async run(ctx, input) {
		if (ctx.origin === undefined) {
			return errorReply('invalid', '更新リンクの origin が分からない。ダッシュボードからやり直してくれ。');
		}

		const deadlineAt = Date.now() + PROMOTION_DEADLINE_MS;
		const { created, campaign, targets } = await ctx.guildStore.startPromotionCampaign(input.fiscal_year, deadlineAt, ctx.origin);
		if (!created) {
			if (campaign.fiscalYear !== input.fiscal_year) {
				return errorReply(
					'conflict',
					`**${campaign.fiscalYear}年度の一括進級が実行中**（受付 ${formatJst(campaign.deadlineAt)} まで）。終わるまで新しく始められない。`,
				);
			}
			return errorReply(
				'conflict',
				`**${campaign.fiscalYear}年度の一括進級は実行済み**。二重に進級させないため、やり直すときはダッシュボードの部員詳細で学年を直してくれ。`,
			);
		}

		await ctx.guildStore.recordAudit({
			actorId: ctx.actor.id,
			action: 'year.promotion.start',
			target: String(campaign.fiscalYear),
			detail: { targets: targets.length },
		});

		let enqueued = 0;
		try {
			enqueued = (await ctx.guildStore.enqueueRoleResync()).enqueued;
		} catch (error) {
			console.error('role resync enqueue failed after promotion', { error: String(error) });
		}

		return reply(
			[
				`**${campaign.fiscalYear}年度の一括進級を適用した**`,
				`- 学年: ${targets.length} 名を1つ進めた`,
				`- 学年ロール: ${enqueued} 名を再同期キューに積んだ`,
				`- DM: ${targets.length} 名に順次送る（時間がかかる）`,
				`- 更新の受付: ${formatJst(campaign.deadlineAt)} まで（JST）`,
				'- DM を送れなかった人は、まとめて承認待ちに積む',
			].join('\n'),
		);
	},
});

export const memberPromotionUnreachable = defineAction({
	id: 'member.promotion.unreachable',
	description: 'DM を送れなかった人の確認を記録する',
	permission: 'admin',
	input: z.object({ fiscal_year: z.coerce.number().int(), discord_ids: z.array(z.string()).optional() }),
	async run(ctx, input) {
		const ids = input.discord_ids ?? [];
		await ctx.guildStore.recordAudit({
			actorId: ctx.actor.id,
			action: 'member.promotion.unreachable',
			target: String(input.fiscal_year),
			detail: { discordIds: ids },
		});
		return reply(
			[
				`**${input.fiscal_year}年度**: DM を送れなかった人（${ids.length} 名）の確認を記録した。`,
				'ギルド内で個別に確認して、必要ならダッシュボードの部員詳細で学年を直してくれ。',
			].join('\n'),
		);
	},
});
