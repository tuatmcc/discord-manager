import { describe, expect, it } from 'vitest';
import {
	formatJst,
	isPromotionTarget,
	nextPromotionGrade,
	PROMOTION_DEADLINE_MS,
	promotionNote,
	promotionPreview,
	promotionUpdateUrl,
} from './promotion';

describe('進級の対象', () => {
	it('学部1〜修士2だけが対象（OB・OG・学年不明は対象外）', () => {
		for (const grade of [1, 2, 3, 4, 5, 6]) expect(isPromotionTarget(grade)).toBe(true);
		for (const grade of [0, 7, 8, 9, 10]) expect(isPromotionTarget(grade)).toBe(false);
		expect(isPromotionTarget(null)).toBe(false);
	});

	it('更新の受付期間は2週間', () => {
		expect(PROMOTION_DEADLINE_MS).toBe(14 * 24 * 60 * 60 * 1000);
	});
});

describe('機械的に進める学年', () => {
	it('学部1〜3 は1つ上がる', () => {
		expect(nextPromotionGrade(1)).toBe(2);
		expect(nextPromotionGrade(2)).toBe(3);
		expect(nextPromotionGrade(3)).toBe(4);
	});

	it('学部4年は大学院進学で修士1年、修士1年は修士2年', () => {
		expect(nextPromotionGrade(4)).toBe(5);
		expect(nextPromotionGrade(5)).toBe(6);
	});

	it('修士2年は卒業で OB・OG', () => {
		expect(nextPromotionGrade(6)).toBe(10);
		expect(nextPromotionGrade(10)).toBeNull();
	});

	it('履歴の備考は卒業と大学院進学だけ入れる', () => {
		expect(promotionNote(6, 10)).toBe('卒業');
		expect(promotionNote(4, 5)).toBe('大学院に進学');
		expect(promotionNote(2, 3)).toBeNull();
		expect(promotionNote(5, 6)).toBeNull();
	});
});

describe('promotionPreview', () => {
	it('対象と遷移内訳を出し、対象外を数える', () => {
		const preview = promotionPreview([
			{ discordId: 'a', grade: 1 },
			{ discordId: 'b', grade: 1 },
			{ discordId: 'c', grade: 6 },
			{ discordId: 'd', grade: 10 },
			{ discordId: 'e', grade: null },
		]);
		expect(preview.targets).toEqual([
			{ discordId: 'a', gradeFrom: 1, gradeTo: 2 },
			{ discordId: 'b', gradeFrom: 1, gradeTo: 2 },
			{ discordId: 'c', gradeFrom: 6, gradeTo: 10 },
		]);
		expect(preview.excludedCount).toBe(2);
		expect(preview.transitions).toEqual([
			{ from: 1, to: 2, count: 2 },
			{ from: 6, to: 10, count: 1 },
		]);
	});
});

describe('登録情報更新の URL', () => {
	it('origin があれば /apply を指す', () => {
		expect(promotionUpdateUrl({ origin: 'https://example.com' })).toBe('https://example.com/apply');
	});

	it('origin が無ければ null', () => {
		expect(promotionUpdateUrl({ origin: null })).toBeNull();
		expect(promotionUpdateUrl({ origin: '' })).toBeNull();
	});
});

describe('formatJst', () => {
	it('JST の YYYY-MM-DD HH:mm にする', () => {
		expect(formatJst(Date.UTC(2026, 3, 14, 14, 59))).toBe('2026-04-14 23:59');
	});
});
