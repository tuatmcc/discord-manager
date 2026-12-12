import type { PromotionCampaign, PromotionTarget } from '../domain/types';
import { promotionDmMessage } from '../discord/promotion';
import * as queries from './queries';
import type { SqlDatabase } from './sql';

/** 1回の alarm で送る人数。Free プランのサブリクエスト上限（1人2回）に収める。 */
export const PROMOTION_DM_BATCH_SIZE = 10;
export const PROMOTION_DM_BATCH_DELAY_MS = 1_000;

export type PromotionDmRest = {
	createDM(userId: string): Promise<{ id: string }>;
	sendMessage(channelId: string, body: unknown): Promise<{ id: string }>;
};

export type PromotionDmBatch = {
	/** このバッチで送信した数・送信できなかった数。 */
	sent: number;
	failed: number;
	/** まだ送っていない人数。0 なら初期 DM は全部試し終えている。 */
	remaining: number;
	/** 初期 DM を全部試し終えた回だけ、送れなかった人を返す（報告済みなら null）。 */
	unreachable: PromotionTarget[] | null;
};

/**
 * 未送信の一括進級の報告 DM を少しずつ送る。送信済みの印を都度付けるので、
 * alarm が途中で切れても次の tick で続きから再開できる。
 */
export async function deliverPromotionDms(params: {
	db: SqlDatabase;
	campaign: PromotionCampaign;
	rest: PromotionDmRest;
	batchSize?: number;
}): Promise<PromotionDmBatch> {
	const { db, campaign, rest } = params;
	const batchSize = params.batchSize ?? PROMOTION_DM_BATCH_SIZE;
	const targets = queries.listPromotionTargets(db, campaign.fiscalYear);
	const pending = targets.filter((target) => target.dmState === 'pending');

	let sent = 0;
	let failed = 0;
	for (const target of pending.slice(0, batchSize)) {
		try {
			const dm = await rest.createDM(target.discordId);
			await rest.sendMessage(dm.id, promotionDmMessage(campaign, target));
			queries.markPromotionDm(db, campaign.fiscalYear, target.discordId, 'sent');
			sent += 1;
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error);
			console.error('promotion dm failed', { discordId: target.discordId, message });
			queries.markPromotionDm(db, campaign.fiscalYear, target.discordId, 'failed', message.slice(0, 200));
			failed += 1;
		}
	}

	const remaining = pending.length - sent - failed;
	if (remaining > 0) return { sent, failed, remaining, unreachable: null };
	if (queries.promotionUnreachableReportedAt(db, campaign.fiscalYear) !== null) {
		return { sent, failed, remaining: 0, unreachable: null };
	}

	queries.markPromotionUnreachableReported(db, campaign.fiscalYear);
	const unreachable = queries.listPromotionTargets(db, campaign.fiscalYear).filter((target) => target.dmState === 'failed');
	return { sent, failed, remaining: 0, unreachable: unreachable.length > 0 ? unreachable : null };
}
