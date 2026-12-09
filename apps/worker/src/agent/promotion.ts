import { gradeLabel, OB_OG_GRADE } from './grade';
import type { PromotionChoice } from './types';

/**
 * 4月の進級確認。
 *
 * 入学年度は持たないので、学年は本人の回答で上げる（運用ではなく仕組みにする）。
 * 選択肢と DM の文面は学年ごとに変える。学部4年と修士2年は進学・卒業も選べる。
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
	choice: Exclude<PromotionChoice, 'other' | 'unanswered'> | 'other';
	label: string;
	style: 'primary' | 'secondary' | 'danger';
};

/**
 * 学年ごとの選択肢。
 *
 * - 学部1〜3: 進級した / 留年・休学などで学年はそのまま / 退部する
 * - 修士1: 同じ（進級すると修士2年）
 * - 学部4: 大学院に進学（修士1年）/ 卒業してOB・OG / 留年 / 退部する
 * - 修士2: 博士後期へ進学 / 卒業してOB・OG / 留年 / 退部する
 *
 * どれにも当てはまらない事情は「その他」（自由記述 → 管理者の承認待ち）。
 */
export function promotionOptions(grade: number): PromotionOption[] {
	const stay = (label: string): PromotionOption => ({ choice: 'stay', label, style: 'secondary' });
	const leave: PromotionOption = { choice: 'leave', label: '退部する', style: 'danger' };
	const other: PromotionOption = { choice: 'other', label: 'その他', style: 'secondary' };

	if (grade === 1 || grade === 2 || grade === 3 || grade === 5) {
		return [{ choice: 'advance', label: '進級した', style: 'primary' }, stay('留年・休学などで学年はそのまま'), leave, other];
	}
	if (grade === 4) {
		return [
			{ choice: 'advance', label: '大学院に進学（修士1年）', style: 'primary' },
			{ choice: 'graduate', label: '卒業してOB・OG', style: 'primary' },
			stay('留年'),
			leave,
			other,
		];
	}
	if (grade === 6) {
		return [
			{ choice: 'doctor', label: '博士後期へ進学', style: 'primary' },
			{ choice: 'graduate', label: '卒業してOB・OG', style: 'primary' },
			stay('留年'),
			leave,
			other,
		];
	}
	return [];
}

export type PromotionOutcome = {
	/** 反映後の学年。退部でも台帳の学年は残す。 */
	grade: number;
	status: 'active' | 'left';
	/** 年度レコードに残す理由。 */
	note: string | null;
};

/**
 * 回答から台帳の反映内容を決める。
 *
 * 博士後期課程は学年として持たないので、進学も卒業も OB/OG に寄せる（理由は note に残す）。
 * 退部は学年を変えずに status だけ落とす。
 */
export function promotionOutcome(grade: number, choice: PromotionChoice): PromotionOutcome | null {
	switch (choice) {
		case 'advance':
			if (grade >= 1 && grade <= 3) return { grade: grade + 1, status: 'active', note: null };
			if (grade === 4) return { grade: 5, status: 'active', note: '大学院に進学' };
			if (grade === 5) return { grade: 6, status: 'active', note: null };
			return null;
		case 'stay':
			return { grade, status: 'active', note: null };
		case 'graduate':
			return grade === 4 || grade === 6 ? { grade: OB_OG_GRADE, status: 'active', note: '卒業' } : null;
		case 'doctor':
			return grade === 6 ? { grade: OB_OG_GRADE, status: 'active', note: '博士後期へ進学' } : null;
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

/** DM の本文。学年ごとに何を聞くか変える。 */
export function promotionPrompt(grade: number, options: { reminder?: boolean } = {}): string {
	// 学部4と修士2は「学年」ではなく「進路」を聞く。
	const question = grade === 4 || grade === 6 ? '今年度の進路を教えてくれ' : '今年度の学年を教えてくれ';
	const lines = [`${question}。現在: ${gradeLabel(grade)}`];
	if (grade >= 1 && grade <= 3) {
		lines.push(`進級したなら ${gradeLabel(grade + 1)}、留年・休学などなら ${gradeLabel(grade)}のまま。`);
	} else if (grade === 4) {
		lines.push('大学院に進学するなら 修士1年、卒業するなら OB・OG、留年なら 学部4年のまま。');
	} else if (grade === 5) {
		lines.push('進級したなら 修士2年、留年・休学などなら 修士1年のまま。');
	} else if (grade === 6) {
		lines.push('博士後期へ進学する場合も卒業する場合も OB・OG になる（理由は記録に残す）。留年なら 修士2年のまま。');
	}
	if (options.reminder) lines.push('まだ回答が無い。期限を過ぎると据え置きになる。');
	return lines.join('\n');
}
