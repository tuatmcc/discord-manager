import { z } from 'zod';
import { defineAction } from './registry';
import { logError } from '../errors';
import { container, separator, text } from '../discord/components';
import type { PendingField } from '../domain/types';
import type { ActionErrorCode, Reply } from './types';
import { promotionFiscalYearOf } from '../domain/grade';
import { formatJst, isPromotionTarget, PROMOTION_DEADLINE_MS } from '../domain/promotion';
import { promotionDmMessage } from '../discord/promotion';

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
		const result = await ctx.ledger.snapshotYear(input.fiscal_year);
		return reply(`**${result.fiscalYear}年度**のスナップショットを記録した（${result.count} 件）。`);
	},
});

/**
 * 4月の進級確認を始める。
 *
 * 入学年度は持たないので、学年は本人の回答で上げる（運用ではなく仕組み）。
 * DM を送る前に、対象者と期限を承認待ちで見せてから実行する。
 */
export const yearRollover = defineAction({
	id: 'year.rollover',
	llm: true,
	description: '4月の進級確認（DM）を始める',
	permission: 'admin',
	input: fiscalYearInput,
	async run(ctx, input) {
		const settings = await ctx.ledger.getSettings();
		const fiscalYear = input.fiscal_year ?? promotionFiscalYearOf(new Date(), settings.fiscalStartMonth);

		const open = await ctx.ledger.getOpenPromotionCampaign();
		if (open) {
			return errorReply(
				'conflict',
				`**${open.fiscalYear}年度の進級確認が実行中**（回答期限 ${formatJst(open.deadlineAt)}）。\n終わるまで新しく始められない。`,
			);
		}
		const existing = await ctx.ledger.getPromotionCampaign(fiscalYear);
		if (existing) {
			return errorReply(
				'conflict',
				`**${fiscalYear}年度の進級確認は実行済み**（${existing.closedAt === null ? '実行中' : `終了 ${formatJst(existing.closedAt)}`}）。\n二重に進級させないため、やり直すときはダッシュボードの部員詳細で学年を直してくれ。`,
			);
		}

		const targets = (await ctx.ledger.listMembers({ status: 'active' })).filter((member) => isPromotionTarget(member.grade));
		if (targets.length === 0) {
			return errorReply('invalid', '対象者が居ない（学部1〜修士2の在籍者が対象。OB/OG と学年不明は対象外）。');
		}

		const deadlineAt = Date.now() + PROMOTION_DEADLINE_MS;
		const fields: PendingField[] = [
			{ label: '対象年度', value: `${fiscalYear}年度` },
			{ label: '対象者', value: `${targets.length} 名（学部1〜修士2の在籍者）` },
			{ label: '回答期限', value: `${formatJst(deadlineAt)}（JST）` },
			{ label: '未回答', value: '期限後に据え置き（学年を変えない）' },
			{ label: 'DM を送れない人', value: '管理者の承認待ちに積む' },
		];
		const summary = [
			`**${fiscalYear}年度の進級確認**`,
			...fields.map((field) => `${field.label}: ${field.value}`),
			'承認すると対象者へ DM を送る。',
		].join('\n');
		return {
			kind: 'pending',
			actionId: 'year.rollover.start',
			input: { fiscal_year: fiscalYear, deadline_at: deadlineAt },
			summary,
			fields,
		};
	},
});

export const yearRolloverStart = defineAction({
	id: 'year.rollover.start',
	description: '承認済みの進級確認を開始する（DM を送る）',
	permission: 'admin',
	background: true,
	input: z.object({
		fiscal_year: z.coerce.number().int().min(2000).max(2100),
		deadline_at: z.coerce.number().int().positive().optional(),
	}),
	async run(ctx, input) {
		const deadlineAt = input.deadline_at ?? Date.now() + PROMOTION_DEADLINE_MS;
		const { created, campaign, targets } = await ctx.ledger.startPromotionCampaign(input.fiscal_year, deadlineAt);
		if (!created) {
			if (campaign.fiscalYear !== input.fiscal_year) {
				return errorReply(
					'conflict',
					`**${campaign.fiscalYear}年度の進級確認が実行中**（回答期限 ${formatJst(campaign.deadlineAt)}）。終わるまで新しく始められない。`,
				);
			}
			return errorReply(
				'conflict',
				`**${campaign.fiscalYear}年度の進級確認は実行済み**。二重に進級させないため、やり直すときはダッシュボードの部員詳細で学年を直してくれ。`,
			);
		}

		let sent = 0;
		const failed: string[] = [];
		for (const target of targets) {
			try {
				const dm = await ctx.rest.createDM(target.discordId);
				await ctx.rest.sendMessage(dm.id, promotionDmMessage(campaign, target));
				await ctx.ledger.markPromotionDm(campaign.fiscalYear, target.discordId, 'sent');
				sent += 1;
			} catch (error) {
				const message = error instanceof Error ? error.message : String(error);
				console.error('promotion dm failed', { discordId: target.discordId, message });
				try {
					await ctx.ledger.markPromotionDm(campaign.fiscalYear, target.discordId, 'failed', message.slice(0, 200));
				} catch (markError) {
					logError('promotion dm failure not recorded', markError, { discordId: target.discordId });
				}
				failed.push(target.discordId);
			}
		}
		await ctx.ledger.recordAudit({
			actorId: ctx.actor.id,
			action: 'year.promotion.start',
			target: String(campaign.fiscalYear),
			detail: { sent, failed: failed.length },
		});

		if (failed.length > 0) {
			return {
				kind: 'pending',
				actionId: 'member.promotion.unreachable',
				input: { fiscal_year: campaign.fiscalYear, discord_ids: failed },
				summary: `${campaign.fiscalYear}年度の進級確認: DM を送れなかった人 ${failed.length} 名`,
				fields: [
					{ label: '年度', value: `${campaign.fiscalYear}年度` },
					{ label: 'DM 送信', value: `${sent} / ${targets.length} 名` },
					{ label: '送れなかった人', value: failed.map((id) => `<@${id}>`).join(', '), emphasis: true },
					{
						label: '対応',
						value: 'DM が閉じている可能性。ギルド内で確認して、必要ならダッシュボードの部員詳細で学年を直してくれ。',
					},
				],
			};
		}

		return reply(
			[
				`**${campaign.fiscalYear}年度の進級確認を始めた**`,
				`- DM: ${sent} 名に送った`,
				`- 回答期限: ${formatJst(campaign.deadlineAt)}（JST）`,
				'- 未回答は期限後に据え置き',
				'- 期限の7日前と2日前にリマインドする',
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
		await ctx.ledger.recordAudit({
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
