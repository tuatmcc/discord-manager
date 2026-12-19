import { z } from 'zod';
import { defineAction } from './registry';
import { ACTION_IDS } from './ids';
import { container, separator, text } from '../discord/components';
import type { PendingField } from '../domain/types';
import type { ActionErrorCode, Reply } from './types';
import { gradeLabel } from '../domain/grade';
import { promotionFiscalYearOf } from '../domain/fiscal-year';
import { formatJst, isPromotionTarget, promotionPreview, PROMOTION_DEADLINE_MS } from '../domain/promotion';

function reply(body: string): Reply {
	return { kind: 'reply', components: [container([text(body)]), separator()] };
}

function errorReply(code: ActionErrorCode, body: string): Reply {
	return { kind: 'error', code, components: [container([text(body)]), separator()] };
}

const fiscalYearInput = z.object({
	fiscal_year: z.coerce.number().int().min(2000).max(2100).optional().describe('対象年度（省略時は設定の年度開始月から算出）'),
});

export const yearRollover = defineAction({
	id: ACTION_IDS.yearRollover,
	description: '一括進級のプレビューを承認待ちに追加する',
	guidance:
		'この操作自体は進級しない。対象者と進める学年のプレビューを承認待ちに追加する。承認されると year.rollover.start が学年を進め、対象者へ DM を送り、学年ロールを再同期する（裏で実行され完了通知は無い）。同一年度は二重実行できない。',
	permission: 'admin',
	surfaces: { mcp: true },
	input: fiscalYearInput,
	async run(ctx, input) {
		const settings = await ctx.store.getSettings();
		const fiscalYear = input.fiscal_year ?? promotionFiscalYearOf(new Date(), settings.fiscalStartMonth);

		await ctx.store.closeExpiredPromotionCampaign();
		const open = await ctx.store.getOpenPromotionCampaign();
		if (open) {
			return errorReply(
				'conflict',
				`**${open.fiscalYear}年度の一括進級が実行中です**（更新期限 ${formatJst(open.deadlineAt)}）。\n終わるまで新しく始められません。`,
			);
		}
		const existing = await ctx.store.getPromotionCampaign(fiscalYear);
		if (existing) {
			return errorReply(
				'conflict',
				`**${fiscalYear}年度の一括進級は実行済みです**（${existing.closedAt === null ? '実行中' : `終了 ${formatJst(existing.closedAt)}`}）。\n二重に進級させないため、やり直すときはダッシュボードの部員詳細で学年を直してください。`,
			);
		}

		const openPending = (await ctx.store.listPendingDetails('open')).find(
			(pending) =>
				pending.actionId === ACTION_IDS.yearRolloverStart && pending.input.fiscal_year === fiscalYear && pending.expiresAt > Date.now(),
		);
		if (openPending) {
			return errorReply(
				'conflict',
				`**${fiscalYear}年度の一括進級は承認待ちです**。二重に始めないため、承認待ちを処理してからにしてください。`,
			);
		}

		const activeMembers = await ctx.store.listMembers({ status: 'active' });
		const targets = activeMembers.filter((member) => isPromotionTarget(member.grade));
		if (targets.length === 0) {
			return errorReply('invalid', '対象者がいません（学部1〜修士2の在籍者が対象です。OB・OG と学年不明は対象外です）。');
		}

		const transitions = promotionPreview(activeMembers).transitions.map(
			(transition) => `${gradeLabel(transition.from)} → ${gradeLabel(transition.to)}: ${transition.count} 名`,
		);

		const fields: PendingField[] = [
			{ label: '対象年度', value: `${fiscalYear}年度` },
			{ label: '対象者', value: `${targets.length} 名（学部1〜修士2の在籍者）` },
			{ label: '進める学年', value: transitions.join(' / '), emphasis: true },
			{ label: '更新の受付期間', value: '承認から2週間' },
			{ label: 'DM', value: '学年を進めた人に順次送信する（更新リンク付き）' },
			{ label: 'DM を送信できない人', value: '管理者の承認待ちに追加する' },
		];
		const summary = [
			`**${fiscalYear}年度の一括進級**`,
			...fields.map((field) => `${field.label}: ${field.value}`),
			'承認すると対象者の学年を先に進め、対象者へ DM で通知します。',
		].join('\n');
		return {
			kind: 'pending',
			actionId: ACTION_IDS.yearRolloverStart,
			input: { fiscal_year: fiscalYear },
			summary,
			fields,
		};
	},
});

export const yearRolloverStart = defineAction({
	id: ACTION_IDS.yearRolloverStart,
	description: '承認済みの一括進級を適用し、対象者への DM を送る',
	guidance: '承認専用。裏で実行され、結果はログと監査のみ（呼び出し元へ完了結果は返らない）。origin（更新リンク用 URL の起点）が必須。',
	permission: 'admin',
	surfaces: {},
	internal: true,
	background: true,
	destructive: true,
	input: z.object({
		fiscal_year: z.coerce.number().int().min(2000).max(2100).describe('対象年度'),
	}),
	async run(ctx, input) {
		if (ctx.origin === undefined) {
			return errorReply('invalid', '更新リンクの origin が分かりません。ダッシュボードからやり直してください。');
		}

		const deadlineAt = Date.now() + PROMOTION_DEADLINE_MS;
		await ctx.store.closeExpiredPromotionCampaign();
		const { created, campaign, targets } = await ctx.store.startPromotionCampaign(input.fiscal_year, deadlineAt, ctx.origin);
		if (!created) {
			if (campaign.fiscalYear !== input.fiscal_year) {
				return errorReply(
					'conflict',
					`**${campaign.fiscalYear}年度の一括進級が実行中です**（更新期限 ${formatJst(campaign.deadlineAt)}）。終わるまで新しく始められません。`,
				);
			}
			return errorReply(
				'conflict',
				`**${campaign.fiscalYear}年度の一括進級は実行済みです**。二重に進級させないため、やり直すときはダッシュボードの部員詳細で学年を直してください。`,
			);
		}

		await ctx.store.recordAudit({
			actorId: ctx.actor.id,
			action: 'year.promotion.start',
			target: String(campaign.fiscalYear),
			detail: { targets: targets.length },
		});

		let enqueued = 0;
		try {
			enqueued = (await ctx.store.enqueueRoleResync()).enqueued;
		} catch (error) {
			console.error('role resync enqueue failed after promotion', { error: String(error) });
		}

		return reply(
			[
				`**${campaign.fiscalYear}年度の一括進級を適用しました**`,
				`- 学年: ${targets.length} 名を1つ進めました`,
				`- 学年ロール: ${enqueued} 名の再同期を開始しました`,
				`- DM: ${targets.length} 名に順次送信します（時間がかかります）`,
				`- 更新期限: ${formatJst(campaign.deadlineAt)}（JST）`,
				'- DM を送信できなかった人は、まとめて承認待ちに追加します',
			].join('\n'),
		);
	},
});

export const memberPromotionUnreachable = defineAction({
	id: ACTION_IDS.memberPromotionUnreachable,
	description: 'DM を送れなかった人の確認を記録する',
	guidance: '承認専用。一括進級で DM を送れなかった人の確認を監査に記録するだけ。他の状態は変えない。',
	permission: 'admin',
	surfaces: {},
	internal: true,
	input: z.object({
		fiscal_year: z.coerce.number().int().describe('対象年度'),
		discord_ids: z.array(z.string()).optional().describe('DM を送れなかった人の Discord ユーザー ID 一覧'),
	}),
	async run(ctx, input) {
		const ids = input.discord_ids ?? [];
		await ctx.store.recordAudit({
			actorId: ctx.actor.id,
			action: 'member.promotion.unreachable',
			target: String(input.fiscal_year),
			detail: { discordIds: ids },
		});
		return reply(
			[
				`**${input.fiscal_year}年度**: DM を送信できなかった人（${ids.length} 名）の確認を記録しました。`,
				'サーバー内で個別に確認し、必要ならダッシュボードの部員詳細で学年を直してください。',
			].join('\n'),
		);
	},
});
