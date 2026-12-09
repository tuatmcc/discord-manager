import type { GradeSource, GuildSettings, Member } from './types';

/** 年度の区切りは日本時間で考える。海外に置く予定は無いので固定。 */
const JST_OFFSET_MS = 9 * 60 * 60 * 1000;

export const DEFAULT_FISCAL_START_MONTH = 4;
export const DEFAULT_MAX_GRADE = 4;

/**
 * OB・OG を表す学年の番号。博士後期課程は選択肢から外して OB・OG に寄せたので、
 * 台帳に残っている 7〜9（旧・博士1〜3年）も OB・OG とみなす。
 */
export const OB_OG_GRADE = 10;

/** 旧・博士後期課程の 7〜9 を OB・OG に寄せる。それ以外はそのまま。 */
export function normalizeGrade(grade: number): number {
	return grade >= 7 && grade <= 9 ? OB_OG_GRADE : grade;
}

/** 指定した日時が属する年度（4月始まりなら 2026/3/31 → 2025）。 */
export function fiscalYearOf(now: Date, startMonth: number = DEFAULT_FISCAL_START_MONTH): number {
	const jst = new Date(now.getTime() + JST_OFFSET_MS);
	const year = jst.getUTCFullYear();
	const month = jst.getUTCMonth() + 1;
	return month >= startMonth ? year : year - 1;
}

/**
 * 入学年度から学年を導出する。
 *
 * 4月始まりで `fiscalYear - enrolledYear + 1`。入学前（0以下）は null、
 * 上限は maxGrade で頭打ちにする（留年や院生は gradeOverride で扱う）。
 */
export function deriveGrade(
	enrolledYear: number | null,
	now: Date,
	options: { startMonth?: number; maxGrade?: number } = {},
): number | null {
	if (enrolledYear === null) return null;
	const grade = fiscalYearOf(now, options.startMonth ?? DEFAULT_FISCAL_START_MONTH) - enrolledYear + 1;
	if (grade < 1) return null;
	return Math.min(grade, options.maxGrade ?? DEFAULT_MAX_GRADE);
}

/** 上書きがあればそれを、無ければ導出値を使う。 */
export function resolveGrade(
	member: Pick<Member, 'enrolledYear' | 'gradeOverride'>,
	now: Date,
	settings: Pick<GuildSettings, 'fiscalStartMonth' | 'maxGrade'>,
): { grade: number | null; source: GradeSource } {
	if (member.gradeOverride !== null) {
		return { grade: member.gradeOverride, source: 'override' };
	}
	const grade = deriveGrade(member.enrolledYear, now, {
		startMonth: settings.fiscalStartMonth,
		maxGrade: settings.maxGrade,
	});
	return { grade, source: grade === null ? 'unknown' : 'derived' };
}
