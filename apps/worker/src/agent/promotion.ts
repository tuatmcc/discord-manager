import { gradeLabel, OB_OG_GRADE } from './grade';
import type { PromotionChoice } from './types';

/**
 * 4月の進級確認。
 *
 * 入学年度は持たないので、学年は本人の回答で上げる（運用ではなく仕組みにする）。
 * こちらで来年度の学年を計算して提示し、正しいかを確認してもらう。
 * 回答期限を過ぎた未回答は据え置き。
 */
export const PROMOTION_DEADLINE_MS = 14 * 24 * 60 * 60 * 1000;
/** 回答期限の何日前にリマインドするか（2回まで）。 */
export const PROMOTION_REMINDER_OFFSETS_MS = [7 * 24 * 60 * 60 * 1000, 2 * 24 * 60 * 60 * 1000];

/** 進級確認の対象になる学年（学部1〜修士2）。OB/OG と学年不明は対象外。 */
export function isPromotionTarget(grade: number | null): grade is number {
	return grade !== null && grade >= 1 && grade <= 6;
}

/**
 * こちらで計算する来年度の学年。
 *
 * 学部1〜3 は +1、学部4 は大学院進学で修士1、修士1 は修士2。
 * 修士2 は次の学年が無い（博士後期は学年として持たない）ので null。
 */
export function nextPromotionGrade(grade: number): number | null {
	if (grade >= 1 && grade <= 3) return grade + 1;
	if (grade === 4) return 5;
	if (grade === 5) return 6;
	return null;
}

export type PromotionOption = {
	choice: PromotionChoice;
	label: string;
	style: 'primary' | 'secondary' | 'danger';
};

/**
 * DM のボタン。
 *
 * - 学部1〜3・修士1: 合ってる / 違う / 退部する
 * - 学部4: 合ってる（修士1）/ 学部4年のまま（留年）/ 卒業してOB・OG / 違う / 退部する
 * - 修士2: 修士2年のまま（留年）/ 卒業してOB・OG / 違う / 退部する
 */
export function promotionOptions(grade: number): PromotionOption[] {
	if (!isPromotionTarget(grade)) return [];
	const options: PromotionOption[] = [];
	if (nextPromotionGrade(grade) !== null) options.push({ choice: 'confirm', label: '合ってる', style: 'primary' });

	if (grade === 4) {
		options.push({ choice: 'stay', label: '学部4年のまま（留年）', style: 'secondary' });
		options.push({ choice: 'graduate', label: '卒業してOB・OG', style: 'primary' });
	} else if (grade === 6) {
		options.push({ choice: 'stay', label: '修士2年のまま（留年）', style: 'secondary' });
		options.push({ choice: 'graduate', label: '卒業してOB・OG', style: 'primary' });
	}

	options.push({ choice: 'correct', label: '違う', style: 'secondary' });
	options.push({ choice: 'leave', label: '退部する', style: 'danger' });
	return options;
}

/**
 * 「違う」で選ばれた学年を、そのまま受け付けてよいか。
 *
 * 留年（今と同じ学年）と、計算どおりの進級だけ。それ以外は管理者に回す。
 */
export function isPlausibleCorrection(grade: number, selected: number): boolean {
	return selected === grade || selected === nextPromotionGrade(grade);
}

export type PromotionOutcome = {
	/** 反映後の学年。退部でも台帳の学年は残す。 */
	grade: number;
	status: 'active' | 'left';
	/** 年度レコードに残す理由。 */
	note: string | null;
};

/**
 * ボタンの回答から台帳の反映内容を決める。
 *
 * 卒業は OB/OG（grade 10）として台帳に残す（退部とは別）。
 * 退部は学年を変えずに status だけ落とす。
 * 「違う」の学年は `correctPromotion()` が扱う。
 */
export function promotionOutcome(grade: number, choice: PromotionChoice): PromotionOutcome | null {
	switch (choice) {
		case 'confirm': {
			const next = nextPromotionGrade(grade);
			if (next === null) return null;
			return { grade: next, status: 'active', note: grade === 4 ? '大学院に進学' : null };
		}
		case 'stay':
			if (grade !== 4 && grade !== 6) return null;
			return { grade, status: 'active', note: '留年' };
		case 'graduate':
			if (grade !== 4 && grade !== 6) return null;
			return { grade: OB_OG_GRADE, status: 'active', note: '卒業' };
		case 'leave':
			return { grade, status: 'left', note: '退部' };
		default:
			return null;
	}
}

const JST_OFFSET_MS = 9 * 60 * 60 * 1000;

/** JST の「YYYY-MM-DD HH:mm」表記。 */
export function formatJst(ms: number): string {
	const jst = new Date(ms + JST_OFFSET_MS);
	const pad = (value: number) => String(value).padStart(2, '0');
	return `${jst.getUTCFullYear()}-${pad(jst.getUTCMonth() + 1)}-${pad(jst.getUTCDate())} ${pad(jst.getUTCHours())}:${pad(jst.getUTCMinutes())}`;
}

/**
 * DM の本文。来年度の学年をこちらで計算して提示し、正しいかを聞く。
 * 学部4は進学を既定にしつつ留年・卒業も並べ、修士2は次が無いので留年・卒業を提示する。
 */
export function promotionPrompt(grade: number, options: { reminder?: boolean } = {}): string {
	const next = nextPromotionGrade(grade);
	const lines: string[] = [];
	if (next === null) {
		lines.push(`来年度は ${gradeLabel(grade)}のまま（留年）か、卒業して OB・OG です。合ってますか？`);
	} else if (grade === 4) {
		lines.push(`来年度は ${gradeLabel(next)}（大学院に進学）になります。合ってますか？`);
		lines.push('進学しない場合は「学部4年のまま（留年）」か「卒業してOB・OG」を選んでくれ。');
	} else {
		lines.push(`来年度は ${gradeLabel(next)} になります。合ってますか？`);
	}
	if (options.reminder) lines.push('まだ回答が無い。期限を過ぎると据え置きになる。');
	return lines.join('\n');
}
