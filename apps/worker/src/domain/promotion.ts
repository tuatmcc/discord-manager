import { OB_OG_GRADE } from './grade';
import type { PromotionCampaign } from './types';

/** DM で案内する登録情報更新の受付期間。期限を過ぎても更新フォーム自体は使える。 */
export const PROMOTION_DEADLINE_MS = 14 * 24 * 60 * 60 * 1000;

export function isPromotionTarget(grade: number | null): grade is number {
	return grade !== null && grade >= 1 && grade <= 6;
}

/**
 * 機械的に進める先の学年。学部4年は大学院進学、修士2年は卒業として OB・OG にする。
 * 留年や就職などで異なる場合は、本人が更新フォームから修正する。
 */
export function nextPromotionGrade(grade: number): number | null {
	if (grade >= 1 && grade <= 3) return grade + 1;
	if (grade === 4) return 5;
	if (grade === 5) return 6;
	if (grade === 6) return OB_OG_GRADE;
	return null;
}

/** 進級の履歴に残す備考。 */
export function promotionNote(gradeFrom: number, gradeTo: number): string | null {
	if (gradeTo === OB_OG_GRADE) return '卒業';
	if (gradeFrom === 4) return '大学院に進学';
	return null;
}

/** DM に載せる登録情報更新フォームの URL。origin が無い古いキャンペーンでは null。 */
export function promotionUpdateUrl(campaign: Pick<PromotionCampaign, 'origin'>): string | null {
	if (campaign.origin === null || campaign.origin === '') return null;
	return new URL('/apply', campaign.origin).toString();
}

const JST_OFFSET_MS = 9 * 60 * 60 * 1000;

/** JST の「YYYY-MM-DD HH:mm」表記。 */
export function formatJst(ms: number): string {
	const jst = new Date(ms + JST_OFFSET_MS);
	const pad = (value: number) => String(value).padStart(2, '0');
	return `${jst.getUTCFullYear()}-${pad(jst.getUTCMonth() + 1)}-${pad(jst.getUTCDate())} ${pad(jst.getUTCHours())}:${pad(jst.getUTCMinutes())}`;
}
