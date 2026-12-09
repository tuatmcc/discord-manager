import { describe, expect, it } from 'vitest';
import { formatJst, isPromotionTarget, nextGrade, PROMOTION_DEADLINE_MS, promotionOptions } from './promotion';

describe('進級確認の対象', () => {
	it('学部1〜修士2だけが対象（OB/OG・学年不明は対象外）', () => {
		for (const grade of [1, 2, 3, 4, 5, 6]) expect(isPromotionTarget(grade)).toBe(true);
		for (const grade of [0, 7, 8, 9, 10]) expect(isPromotionTarget(grade)).toBe(false);
		expect(isPromotionTarget(null)).toBe(false);
	});

	it('回答期限は2週間', () => {
		expect(PROMOTION_DEADLINE_MS).toBe(14 * 24 * 60 * 60 * 1000);
	});
});

describe('学年ごとの選択肢と次の学年', () => {
	it('学部1〜3 は進級で1つ上がる', () => {
		for (const grade of [1, 2, 3]) {
			expect(promotionOptions(grade).map((option) => option.choice)).toEqual(['advance', 'stay', 'other']);
			expect(nextGrade(grade, 'advance')).toBe(grade + 1);
			expect(nextGrade(grade, 'stay')).toBe(grade);
		}
	});

	it('学部4 は進学（修士1）と卒業（OB/OG）を選べる', () => {
		expect(promotionOptions(4).map((option) => option.choice)).toEqual(['advance', 'graduate', 'stay', 'other']);
		expect(nextGrade(4, 'advance')).toBe(5);
		expect(nextGrade(4, 'graduate')).toBe(10);
		expect(nextGrade(4, 'stay')).toBe(4);
	});

	it('修士1 は進級で修士2', () => {
		expect(promotionOptions(5).map((option) => option.choice)).toEqual(['advance', 'stay', 'other']);
		expect(nextGrade(5, 'advance')).toBe(6);
	});

	it('修士2 は卒業（OB/OG）か据え置き', () => {
		expect(promotionOptions(6).map((option) => option.choice)).toEqual(['graduate', 'stay', 'other']);
		expect(nextGrade(6, 'graduate')).toBe(10);
		expect(nextGrade(6, 'advance')).toBeNull();
	});

	it('対象外の学年は選択肢が無い', () => {
		expect(promotionOptions(10)).toEqual([]);
		expect(promotionOptions(7)).toEqual([]);
	});
});

describe('formatJst', () => {
	it('JST の YYYY-MM-DD HH:mm にする', () => {
		expect(formatJst(Date.UTC(2026, 3, 14, 14, 59))).toBe('2026-04-14 23:59');
	});
});
