import { OB_OG_GRADE } from './grade';
import type { Member, PromotionCampaign } from './types';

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

export type PromotionPreviewTarget = { discordId: string; gradeFrom: number; gradeTo: number };
export type PromotionTransition = { from: number; to: number; count: number };

/** 一括進級の対象プレビュー。在籍者のうち学部1〜修士2が対象で、残りは対象外として数える。 */
export function promotionPreview(members: readonly Pick<Member, 'discordId' | 'grade'>[]): {
	targets: PromotionPreviewTarget[];
	excludedCount: number;
	transitions: PromotionTransition[];
} {
	const targets: PromotionPreviewTarget[] = [];
	let excludedCount = 0;
	const transitionCounts = new Map<string, PromotionTransition>();
	for (const member of members) {
		const gradeTo = member.grade === null ? null : nextPromotionGrade(member.grade);
		if (!isPromotionTarget(member.grade) || gradeTo === null) {
			excludedCount += 1;
			continue;
		}
		targets.push({ discordId: member.discordId, gradeFrom: member.grade, gradeTo });
		const key = `${member.grade}->${gradeTo}`;
		const transition = transitionCounts.get(key) ?? { from: member.grade, to: gradeTo, count: 0 };
		transition.count += 1;
		transitionCounts.set(key, transition);
	}
	return { targets, excludedCount, transitions: [...transitionCounts.values()].sort((a, b) => a.from - b.from) };
}

export function promotionNote(gradeFrom: number, gradeTo: number): string | null {
	if (gradeTo === OB_OG_GRADE) return '卒業';
	if (gradeFrom === 4) return '大学院に進学';
	return null;
}

export function promotionUpdateUrl(campaign: Pick<PromotionCampaign, 'origin'>): string | null {
	if (campaign.origin === null || campaign.origin === '') return null;
	return new URL('/apply', campaign.origin).toString();
}

const JST_OFFSET_MS = 9 * 60 * 60 * 1000;

export function formatJst(ms: number): string {
	const jst = new Date(ms + JST_OFFSET_MS);
	const pad = (value: number) => String(value).padStart(2, '0');
	return `${jst.getUTCFullYear()}-${pad(jst.getUTCMonth() + 1)}-${pad(jst.getUTCDate())} ${pad(jst.getUTCHours())}:${pad(jst.getUTCMinutes())}`;
}
