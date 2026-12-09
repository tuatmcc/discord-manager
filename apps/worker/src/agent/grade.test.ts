import { describe, expect, it } from 'vitest';
import { fiscalYearOf, gradeLabel, GRADE_OPTIONS, normalizeGrade, OB_OG_GRADE } from './grade';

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

describe('学年の表記', () => {
	it('学部1〜4・修士1〜2・OB/OG の7件', () => {
		expect(GRADE_OPTIONS.map((option) => option.label)).toEqual([
			'学部1年',
			'学部2年',
			'学部3年',
			'学部4年',
			'修士1年',
			'修士2年',
			'OB・OG',
		]);
		expect(GRADE_OPTIONS.map((option) => option.value)).toEqual(['1', '2', '3', '4', '5', '6', '10']);
	});

	it('台帳の数値から課程つきのラベルに戻す', () => {
		expect(gradeLabel(1)).toBe('学部1年');
		expect(gradeLabel(6)).toBe('修士2年');
		expect(gradeLabel(10)).toBe('OB・OG');
		expect(gradeLabel(8)).toBe('8年');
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
