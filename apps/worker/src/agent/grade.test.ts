import { describe, expect, it } from 'vitest';
import { deriveGrade, fiscalYearOf, normalizeGrade, OB_OG_GRADE, resolveGrade } from './grade';

const jst = (iso: string) => new Date(iso);

describe('fiscalYearOf', () => {
	it('3/31 23:59 JST は前年度', () => {
		expect(fiscalYearOf(jst('2026-03-31T14:59:00Z'))).toBe(2025);
	});

	it('4/1 00:00 JST で年度が変わる', () => {
		expect(fiscalYearOf(jst('2026-03-31T15:00:00Z'))).toBe(2026);
	});

	it('開始月を変えられる', () => {
		expect(fiscalYearOf(jst('2026-01-10T00:00:00Z'), 1)).toBe(2026);
		expect(fiscalYearOf(jst('2025-12-31T00:00:00Z'), 1)).toBe(2025);
	});
});

describe('deriveGrade', () => {
	const now = jst('2026-06-01T00:00:00Z'); // 2026年度

	it('入学年度から学年を出す', () => {
		expect(deriveGrade(2026, now)).toBe(1);
		expect(deriveGrade(2024, now)).toBe(3);
	});

	it('maxGrade で頭打ちにする', () => {
		expect(deriveGrade(2020, now)).toBe(4);
		expect(deriveGrade(2020, now, { maxGrade: 6 })).toBe(6);
	});

	it('入学前は null', () => {
		expect(deriveGrade(2027, now)).toBeNull();
	});

	it('入学年度が無ければ null', () => {
		expect(deriveGrade(null, now)).toBeNull();
	});
});

describe('resolveGrade', () => {
	const now = jst('2026-06-01T00:00:00Z');
	const settings = { fiscalStartMonth: 4, maxGrade: 4 };

	it('上書きがあればそれを使う', () => {
		expect(resolveGrade({ enrolledYear: 2024, gradeOverride: 2 }, now, settings)).toEqual({ grade: 2, source: 'override' });
	});

	it('上書きが無ければ導出する', () => {
		expect(resolveGrade({ enrolledYear: 2024, gradeOverride: null }, now, settings)).toEqual({ grade: 3, source: 'derived' });
	});

	it('入学年度も上書きも無ければ unknown', () => {
		expect(resolveGrade({ enrolledYear: null, gradeOverride: null }, now, settings)).toEqual({ grade: null, source: 'unknown' });
	});
});

describe('normalizeGrade', () => {
	it('旧・博士後期課程の 7〜9 は OB/OG に寄せる', () => {
		expect(OB_OG_GRADE).toBe(10);
		for (const grade of [7, 8, 9]) expect(normalizeGrade(grade)).toBe(10);
	});

	it('学部・修士・OB/OG はそのまま', () => {
		for (const grade of [1, 2, 3, 4, 5, 6, 10]) expect(normalizeGrade(grade)).toBe(grade);
	});
});
