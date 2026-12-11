import { gradeLabel, OB_OG_GRADE } from './grade';
import type { PromotionChoice } from './types';

export const PROMOTION_DEADLINE_MS = 14 * 24 * 60 * 60 * 1000;
export const PROMOTION_REMINDER_OFFSETS_MS = [7 * 24 * 60 * 60 * 1000, 2 * 24 * 60 * 60 * 1000];

export function isPromotionTarget(grade: number | null): grade is number {
	return grade !== null && grade >= 1 && grade <= 6;
}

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

export function promotionOptions(grade: number): PromotionOption[] {
	if (!isPromotionTarget(grade)) return [];
	if (grade === 4) {
		return [
			{ choice: 'confirm', label: '合ってる', style: 'primary' },
			{ choice: 'stay', label: '学部4年のまま（留年）', style: 'secondary' },
			{ choice: 'graduate', label: '卒業してOB・OG', style: 'primary' },
			{ choice: 'correct', label: '違う', style: 'secondary' },
		];
	}
	if (grade === 6) {
		return [
			{ choice: 'stay', label: '修士2年のまま（留年）', style: 'secondary' },
			{ choice: 'graduate', label: '卒業してOB・OG', style: 'primary' },
			{ choice: 'correct', label: '違う', style: 'secondary' },
		];
	}
	return [
		{ choice: 'confirm', label: '合ってる', style: 'primary' },
		{ choice: 'correct', label: '違う', style: 'secondary' },
	];
}

export function isPlausibleCorrection(grade: number, selected: number): boolean {
	return selected === grade || selected === nextPromotionGrade(grade) || selected === OB_OG_GRADE;
}

export type PromotionOutcome = {
	grade: number;
	note: string | null;
};

export function promotionOutcome(grade: number, choice: PromotionChoice): PromotionOutcome | null {
	switch (choice) {
		case 'confirm': {
			if (grade >= 1 && grade <= 3) return { grade: grade + 1, note: null };
			if (grade === 4) return { grade: 5, note: '大学院に進学' };
			if (grade === 5) return { grade: 6, note: null };
			return null;
		}
		case 'stay':
			if (grade !== 4 && grade !== 6) return null;
			return { grade, note: '留年' };
		case 'graduate':
			if (grade !== 4 && grade !== 6) return null;
			return { grade: OB_OG_GRADE, note: '卒業' };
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

export function promotionPrompt(grade: number, options: { reminder?: boolean } = {}): string {
	const next = nextPromotionGrade(grade);
	const lines: string[] = [];
	if (grade === 6) {
		lines.push(`来年度は ${gradeLabel(6)}のまま（留年）か、卒業して OB・OG だ。`);
	} else if (grade === 4) {
		lines.push(`来年度は ${gradeLabel(5)}（大学院に進学） になる。合ってるか？`);
	} else if (next !== null) {
		lines.push(`来年度は ${gradeLabel(next)} になる。合ってるか？`);
	}
	if (options.reminder) lines.push('まだ回答が無い。期限を過ぎると据え置きになる。');
	return lines.join('\n');
}
