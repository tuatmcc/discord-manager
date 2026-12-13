import { describe, expect, it } from 'vitest';
import { assertAssignableGrade, gradeLabel, GRADE_OPTIONS, isAssignableGrade, OB_OG_GRADE, storedGradeLabel } from './grade';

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

	it('保存済みの 7〜9 は番号のまま表示する', () => {
		expect(storedGradeLabel(7)).toBe('7年');
		expect(storedGradeLabel(1)).toBe('学部1年');
	});
});

describe('学年の検証', () => {
	it('学部1〜4・修士1〜2・OB・OG だけ通す', () => {
		for (const grade of [1, 2, 3, 4, 5, 6, 10]) {
			expect(isAssignableGrade(grade)).toBe(true);
			expect(assertAssignableGrade(grade)).toBe(grade);
		}
	});

	it('旧・博士後期課程の 7〜9 は OB・OG に寄せず、エラーにする', () => {
		expect(OB_OG_GRADE).toBe(10);
		for (const grade of [7, 8, 9]) {
			expect(isAssignableGrade(grade)).toBe(false);
			expect(() => assertAssignableGrade(grade)).toThrow(/使用できません/);
		}
	});
});
