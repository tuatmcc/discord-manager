import type { GuildSettings } from './types';

/** 年度の区切りは日本時間で考える。海外に置く予定は無いので固定。 */
const JST_OFFSET_MS = 9 * 60 * 60 * 1000;

export const DEFAULT_FISCAL_START_MONTH = 4;

/** 指定した日時が属する年度（4月始まりなら 2026/3/31 → 2025）。 */
export function fiscalYearOf(now: Date, startMonth: number = DEFAULT_FISCAL_START_MONTH): number {
	const jst = new Date(now.getTime() + JST_OFFSET_MS);
	const year = jst.getUTCFullYear();
	const month = jst.getUTCMonth() + 1;
	return month >= startMonth ? year : year - 1;
}

/**
 * OB・OG を表す学年の番号。博士後期課程は選択肢から外して OB・OG に寄せたので、
 * 台帳に残っている 7〜9（旧・博士1〜3年）も OB・OG とみなす。
 */
export const OB_OG_GRADE = 10;

/** 旧・博士後期課程の 7〜9 を OB・OG に寄せる。それ以外はそのまま。 */
export function normalizeGrade(grade: number): number {
	return grade >= 7 && grade <= 9 ? OB_OG_GRADE : grade;
}

/**
 * 学年の選択肢。台帳は整数で持つので、課程はそのまま番号に対応させる
 * （4=学部4年、5=修士1年、6=修士2年、10=OB・OG）。博士後期課程は選択肢に置かず OB・OG に寄せる。
 * 7〜9 は使わない（既存データの番号を振り直さないため、OB・OG は 10 のまま）。
 */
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

/** 学年の表示。台帳の数値から課程つきのラベルに戻す。 */
export function gradeLabel(grade: number): string {
	return GRADE_LABELS.get(grade) ?? `${grade}年`;
}

/** 学年が変わったときにロールを付け替えられるか（表示用）。 */
export function isKnownGrade(grade: number | null): grade is number {
	return grade !== null;
}

/** 年度の途中（5/1 JST）を基準日にする。 */
export function dateInFiscalYear(fiscalYear: number): Date {
	return new Date(Date.UTC(fiscalYear, 4, 1));
}

/** 年度開始月だけを使う（設定の形をこのモジュールに閉じ込めない）。 */
export type FiscalSettings = Pick<GuildSettings, 'fiscalStartMonth'>;
