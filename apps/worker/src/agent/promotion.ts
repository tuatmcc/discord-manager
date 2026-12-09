import { gradeLabel, OB_OG_GRADE } from './grade';

/**
 * 4月の進級確認。
 *
 * 入学年度は持たないので、学年は本人の回答で1つ上げる（運用ではなく仕組みにする）。
 * 回答は Yes / No / その他。学部4年と修士2年は卒業（OB/OG）も選べる。
 * 回答期限を過ぎた未回答は据え置き。
 */
export const PROMOTION_DEADLINE_MS = 14 * 24 * 60 * 60 * 1000;
/** 回答期限の何日前にリマインドするか（2回まで）。 */
export const PROMOTION_REMINDER_OFFSETS_MS = [7 * 24 * 60 * 60 * 1000, 2 * 24 * 60 * 60 * 1000];

/** 進級確認の対象になる学年（学部1〜修士2）。OB/OG と学年不明は対象外。 */
export function isPromotionTarget(grade: number | null): grade is number {
	return grade !== null && grade >= 1 && grade <= 6;
}

export type PromotionOption = {
	choice: 'advance' | 'stay' | 'graduate' | 'other';
	label: string;
	/** その選択で決まる学年。その他は本人が選ぶので null。 */
	gradeTo: number | null;
};

/**
 * 学年ごとの選択肢。
 *
 * - 学部1〜3: 進級（+1）/ 据え置き / その他
 * - 学部4: 進学（修士1）/ 卒業（OB/OG）/ 据え置き / その他
 * - 修士1: 進級（修士2）/ 据え置き / その他
 * - 修士2: 卒業（OB/OG）/ 据え置き / その他
 */
export function promotionOptions(grade: number): PromotionOption[] {
	if (grade >= 1 && grade <= 3) {
		return [
			{ choice: 'advance', label: `進級した（${gradeLabel(grade + 1)}）`, gradeTo: grade + 1 },
			{ choice: 'stay', label: `進級していない（${gradeLabel(grade)}のまま）`, gradeTo: grade },
			{ choice: 'other', label: 'その他', gradeTo: null },
		];
	}
	if (grade === 4) {
		return [
			{ choice: 'advance', label: '進学した（修士1年）', gradeTo: 5 },
			{ choice: 'graduate', label: '卒業した（OB/OG）', gradeTo: OB_OG_GRADE },
			{ choice: 'stay', label: '進級していない（学部4年のまま）', gradeTo: 4 },
			{ choice: 'other', label: 'その他', gradeTo: null },
		];
	}
	if (grade === 5) {
		return [
			{ choice: 'advance', label: '進級した（修士2年）', gradeTo: 6 },
			{ choice: 'stay', label: '進級していない（修士1年のまま）', gradeTo: 5 },
			{ choice: 'other', label: 'その他', gradeTo: null },
		];
	}
	if (grade === 6) {
		return [
			{ choice: 'graduate', label: '卒業した（OB/OG）', gradeTo: OB_OG_GRADE },
			{ choice: 'stay', label: '進級していない（修士2年のまま）', gradeTo: 6 },
			{ choice: 'other', label: 'その他', gradeTo: null },
		];
	}
	return [];
}

/** 回答から次の学年を決める。進級できない組み合わせは null。 */
export function nextGrade(grade: number, choice: 'advance' | 'stay' | 'graduate'): number | null {
	const option = promotionOptions(grade).find((item) => item.choice === choice);
	return option?.gradeTo ?? null;
}

const JST_OFFSET_MS = 9 * 60 * 60 * 1000;

/** JST の「YYYY-MM-DD HH:mm」表記。 */
export function formatJst(ms: number): string {
	const jst = new Date(ms + JST_OFFSET_MS);
	const pad = (value: number) => String(value).padStart(2, '0');
	return `${jst.getUTCFullYear()}-${pad(jst.getUTCMonth() + 1)}-${pad(jst.getUTCDate())} ${pad(jst.getUTCHours())}:${pad(jst.getUTCMinutes())}`;
}
