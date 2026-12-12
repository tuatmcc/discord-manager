import { describe, expect, it } from 'vitest';
import { assertKnownGrade, fiscalYearOf, gradeLabel, GRADE_OPTIONS, isKnownGrade, OB_OG_GRADE, promotionFiscalYearOf } from './grade';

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

describe('promotionFiscalYearOf', () => {
	it('3/31 は翌年度（進級後の学年が属する年度）', () => {
		expect(promotionFiscalYearOf(jst('2026-03-31T14:59:00Z'))).toBe(2026);
	});

	it('4/1 はその年度', () => {
		expect(promotionFiscalYearOf(jst('2026-03-31T15:00:00Z'))).toBe(2026);
		expect(promotionFiscalYearOf(jst('2026-06-01T00:00:00Z'))).toBe(2026);
	});

	it('2月は翌年度（今年度の履歴を進級後の学年で上書きしない）', () => {
		expect(promotionFiscalYearOf(jst('2026-02-15T00:00:00Z'))).toBe(2026);
		expect(promotionFiscalYearOf(jst('2025-12-31T15:00:00Z'))).toBe(2026);
	});

	it('開始月を変えても同じ規則になる', () => {
		expect(promotionFiscalYearOf(jst('2026-01-10T00:00:00Z'), 1)).toBe(2026);
		expect(promotionFiscalYearOf(jst('2026-01-10T00:00:00Z'), 4)).toBe(2026);
		expect(promotionFiscalYearOf(jst('2026-02-15T00:00:00Z'), 1)).toBe(2026);
		expect(promotionFiscalYearOf(jst('2026-02-15T00:00:00Z'), 3)).toBe(2026);
	});
});

describe('学年の表記', () => {
	it('学部1〜4・修士1〜2・OB・OG の7件', () => {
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

	it('登録情報の数値から課程つきのラベルに戻す', () => {
		expect(gradeLabel(1)).toBe('学部1年');
		expect(gradeLabel(6)).toBe('修士2年');
		expect(gradeLabel(10)).toBe('OB・OG');
	});

	it('使用しない番号（7〜9 など）はラベルを作らずにエラーにする', () => {
		for (const grade of [0, 7, 8, 9, 11]) {
			expect(() => gradeLabel(grade)).toThrow(/使用できません/);
		}
	});
});

describe('学年の検証', () => {
	it('学部1〜4・修士1〜2・OB・OG だけ通す', () => {
		for (const grade of [1, 2, 3, 4, 5, 6, 10]) {
			expect(isKnownGrade(grade)).toBe(true);
			expect(assertKnownGrade(grade)).toBe(grade);
		}
	});

	it('旧・博士後期課程の 7〜9 は OB・OG に寄せず、エラーにする', () => {
		expect(OB_OG_GRADE).toBe(10);
		for (const grade of [7, 8, 9]) {
			expect(isKnownGrade(grade)).toBe(false);
			expect(() => assertKnownGrade(grade)).toThrow(/使用できません/);
		}
	});
});
