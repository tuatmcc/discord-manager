import type { GuildSettings } from './types';

/** 年度の区切りは日本時間で考える。海外に置く予定は無いので固定。 */
const JST_OFFSET_MS = 9 * 60 * 60 * 1000;

export const DEFAULT_FISCAL_START_MONTH = 4;

function jstMonthOf(now: Date): number {
	return new Date(now.getTime() + JST_OFFSET_MS).getUTCMonth() + 1;
}

/** 指定した日時が属する年度（4月始まりなら 2026/3/31 → 2025）。 */
export function fiscalYearOf(now: Date, startMonth: number = DEFAULT_FISCAL_START_MONTH): number {
	const jst = new Date(now.getTime() + JST_OFFSET_MS);
	const year = jst.getUTCFullYear();
	const month = jst.getUTCMonth() + 1;
	return month >= startMonth ? year : year - 1;
}

/**
 * 進級後の学年が属する年度。開始月より前なら翌年度（4月始まりなら 2月は翌年度）。
 *
 * 進級確認の回答はこの年度のレコードに書く。4月前に今年度へ書くと、進級前の学年の記録を
 * 進級後の学年で上書きしてしまう。
 */
export function promotionFiscalYearOf(now: Date, startMonth: number = DEFAULT_FISCAL_START_MONTH): number {
	const fiscalYear = fiscalYearOf(now, startMonth);
	return jstMonthOf(now) >= startMonth ? fiscalYear : fiscalYear + 1;
}

/** OB・OG を表す学年の番号。博士後期課程は学年として持たず、OB・OG に寄せる。 */
export const OB_OG_GRADE = 10;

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

/**
 * 学年の表示。台帳の数値から課程つきのラベルに戻す。
 *
 * 使わない番号（7〜9 など）が紛れ込んだら、それらしい文字列を作らずに失敗させる。
 */
export function gradeLabel(grade: number): string {
	const label = GRADE_LABELS.get(grade);
	if (label === undefined) throw new Error(`学年 ${grade} は使わない（1〜6 と ${OB_OG_GRADE} だけ）`);
	return label;
}

/** 台帳に置いてよい学年か。 */
export function isKnownGrade(grade: number): boolean {
	return GRADE_LABELS.has(grade);
}

/** 入力の学年を検証する。7〜9 などは OB/OG に寄せず、そのままエラーにする。 */
export function assertKnownGrade(grade: number): number {
	if (!isKnownGrade(grade)) throw new Error(`学年 ${grade} は使わない（学部1〜4・修士1〜2・OB/OG から選ぶ）`);
	return grade;
}

/** 年度の途中（5/1 JST）を基準日にする。 */
export function dateInFiscalYear(fiscalYear: number): Date {
	return new Date(Date.UTC(fiscalYear, 4, 1));
}

/** 年度開始月だけを使う（設定の形をこのモジュールに閉じ込めない）。 */
export type FiscalSettings = Pick<GuildSettings, 'fiscalStartMonth'>;
