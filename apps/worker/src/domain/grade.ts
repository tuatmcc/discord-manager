import type { GuildSettings } from './types';

const JST_OFFSET_MS = 9 * 60 * 60 * 1000;

export const DEFAULT_FISCAL_START_MONTH = 4;

function jstMonthOf(now: Date): number {
	return new Date(now.getTime() + JST_OFFSET_MS).getUTCMonth() + 1;
}

export function fiscalYearOf(now: Date, startMonth: number = DEFAULT_FISCAL_START_MONTH): number {
	const jst = new Date(now.getTime() + JST_OFFSET_MS);
	const year = jst.getUTCFullYear();
	const month = jst.getUTCMonth() + 1;
	return month >= startMonth ? year : year - 1;
}

export function promotionFiscalYearOf(now: Date, startMonth: number = DEFAULT_FISCAL_START_MONTH): number {
	const fiscalYear = fiscalYearOf(now, startMonth);
	return jstMonthOf(now) >= startMonth ? fiscalYear : fiscalYear + 1;
}

export const OB_OG_GRADE = 10;

export const GRADE_OPTIONS = [
	{ label: '学部1年', value: '1' },
	{ label: '学部2年', value: '2' },
	{ label: '学部3年', value: '3' },
	{ label: '学部4年', value: '4' },
	{ label: '修士1年', value: '5' },
	{ label: '修士2年', value: '6' },
	{ label: 'OB・OG', value: String(OB_OG_GRADE) },
];

const GRADE_LABELS = new Map(GRADE_OPTIONS.map((option) => [Number(option.value), option.label]));

/** 使用しない番号（7〜9 など）が紛れ込んだら、それらしい文字列を作らずにエラーにする。 */
export function gradeLabel(grade: number): string {
	const label = GRADE_LABELS.get(grade);
	if (label === undefined) throw new Error(`学年 ${grade} は使用できません（1〜6 と ${OB_OG_GRADE} のみ使用できます）`);
	return label;
}

export function isKnownGrade(grade: number): boolean {
	return GRADE_LABELS.has(grade);
}

/** 入力の学年を検証する。7〜9 などは OB・OG に寄せず、そのままエラーにする。 */
export function assertKnownGrade(grade: number): number {
	if (!isKnownGrade(grade)) throw new Error(`学年 ${grade} は使用できません（学部1〜4・修士1〜2・OB・OG から選んでください）`);
	return grade;
}

export function dateInFiscalYear(fiscalYear: number): Date {
	return new Date(Date.UTC(fiscalYear, 4, 1));
}

export type FiscalSettings = Pick<GuildSettings, 'fiscalStartMonth'>;
