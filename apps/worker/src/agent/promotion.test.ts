import { describe, expect, it } from 'vitest';
import {
	formatJst,
	isPlausibleCorrection,
	isPromotionTarget,
	nextPromotionGrade,
	PROMOTION_DEADLINE_MS,
	promotionOptions,
	promotionOutcome,
	promotionPrompt,
} from './promotion';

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

describe('来年度の学年（こちらで計算して提示する）', () => {
	it('学部1〜3 は1つ上がる', () => {
		expect(nextPromotionGrade(1)).toBe(2);
		expect(nextPromotionGrade(2)).toBe(3);
		expect(nextPromotionGrade(3)).toBe(4);
	});

	it('学部4 は大学院進学で修士1、修士1 は修士2', () => {
		expect(nextPromotionGrade(4)).toBe(5);
		expect(nextPromotionGrade(5)).toBe(6);
	});

	it('修士2 は次が無い（博士後期は学年として持たない）', () => {
		expect(nextPromotionGrade(6)).toBeNull();
		expect(nextPromotionGrade(10)).toBeNull();
	});
});

describe('DM のボタン', () => {
	it('学部1〜3・修士1 は 合ってる / 違う / 退部する', () => {
		for (const grade of [1, 2, 3, 5]) {
			expect(promotionOptions(grade).map((option) => option.label)).toEqual(['合ってる', '違う', '退部する']);
		}
	});

	it('学部4 は 卒業してOB・OG / 留年してもう1年 / 違う（退部は出さない）', () => {
		expect(promotionOptions(4).map((option) => option.label)).toEqual(['卒業してOB・OG', '留年してもう1年', '違う']);
		expect(promotionOptions(4).some((option) => option.choice === 'leave')).toBe(false);
	});

	it('修士2 も同じ3つ（合ってる・退部は出さない）', () => {
		expect(promotionOptions(6).map((option) => option.label)).toEqual(['卒業してOB・OG', '留年してもう1年', '違う']);
		expect(promotionOptions(6).some((option) => option.choice === 'leave')).toBe(false);
	});

	it('OB/OG・学年不明は選択肢が無い', () => {
		expect(promotionOptions(10)).toEqual([]);
		expect(promotionOptions(0)).toEqual([]);
	});

	it('退部は danger、進級・卒業は primary', () => {
		expect(promotionOptions(3).find((option) => option.choice === 'leave')?.style).toBe('danger');
		expect(promotionOptions(3).find((option) => option.choice === 'confirm')?.style).toBe('primary');
		expect(promotionOptions(4).find((option) => option.choice === 'graduate')?.style).toBe('primary');
	});
});

describe('提示どおりの回答', () => {
	it('合ってるで1つ上がる', () => {
		for (const grade of [1, 2, 3]) {
			expect(promotionOutcome(grade, 'confirm')).toEqual({ grade: grade + 1, status: 'active', note: null });
		}
		expect(promotionOutcome(5, 'confirm')).toEqual({ grade: 6, status: 'active', note: null });
	});

	it('学部4の合ってるは修士1（大学院に進学）', () => {
		expect(promotionOutcome(4, 'confirm')).toEqual({ grade: 5, status: 'active', note: '大学院に進学' });
	});

	it('修士2に合ってるは無い', () => {
		expect(promotionOutcome(6, 'confirm')).toBeNull();
	});

	it('留年は学年を変えない', () => {
		expect(promotionOutcome(4, 'stay')).toEqual({ grade: 4, status: 'active', note: '留年' });
		expect(promotionOutcome(6, 'stay')).toEqual({ grade: 6, status: 'active', note: '留年' });
		expect(promotionOutcome(2, 'stay')).toBeNull();
	});

	it('卒業は OB/OG として台帳に残す', () => {
		expect(promotionOutcome(4, 'graduate')).toEqual({ grade: 10, status: 'active', note: '卒業' });
		expect(promotionOutcome(6, 'graduate')).toEqual({ grade: 10, status: 'active', note: '卒業' });
		expect(promotionOutcome(3, 'graduate')).toBeNull();
	});

	it('退部は学年を変えずに status を落とす', () => {
		for (const grade of [1, 2, 3, 5]) {
			expect(promotionOutcome(grade, 'leave')).toEqual({ grade, status: 'left', note: '退部' });
		}
	});

	it('学部4・修士2 は退部を受け付けない（抜けるときは /member leave）', () => {
		expect(promotionOutcome(4, 'leave')).toBeNull();
		expect(promotionOutcome(6, 'leave')).toBeNull();
	});

	it('その他の選択は台帳に反映しない（管理者の承認待ち）', () => {
		expect(promotionOutcome(2, 'other')).toBeNull();
		expect(promotionOutcome(2, 'correct')).toBeNull();
	});
});

describe('「違う」の受け付け', () => {
	it('留年と計算どおりの進級はそのまま受け付ける', () => {
		expect(isPlausibleCorrection(2, 3)).toBe(true);
		expect(isPlausibleCorrection(2, 2)).toBe(true);
		expect(isPlausibleCorrection(4, 5)).toBe(true);
		expect(isPlausibleCorrection(5, 6)).toBe(true);
		expect(isPlausibleCorrection(6, 6)).toBe(true);
	});

	it('飛び級・戻り・OB/OG は管理者に回す', () => {
		expect(isPlausibleCorrection(2, 5)).toBe(false);
		expect(isPlausibleCorrection(3, 1)).toBe(false);
		expect(isPlausibleCorrection(2, 10)).toBe(false);
		expect(isPlausibleCorrection(6, 5)).toBe(false);
	});
});

describe('DM の文面', () => {
	it('学部1〜3 は来年度の学年を提示して確認する', () => {
		const body = promotionPrompt(1);
		expect(body).toBe('来年度は 学部2年 になります。合ってますか？');
		expect(promotionPrompt(3)).toContain('来年度は 学部4年 になります');
	});

	it('修士1 は修士2を提示する', () => {
		expect(promotionPrompt(5)).toContain('来年度は 修士2年 になります');
	});

	it('学部4 は卒業か留年の2択を提示し、進学は「違う」から案内する', () => {
		const body = promotionPrompt(4);
		expect(body).toContain('「卒業してOB・OG」か「留年してもう1年」のどちらかです');
		expect(body).toContain('大学院に進学する場合は「違う」から 修士1年 を選んでくれ。');
	});

	it('修士2 は卒業か留年の2択を提示する', () => {
		const body = promotionPrompt(6);
		expect(body).toContain('「卒業してOB・OG」か「留年してもう1年」のどちらかです。合ってますか？');
	});

	it('リマインドは未回答であることを添える', () => {
		expect(promotionPrompt(3, { reminder: true })).toContain('まだ回答が無い');
		expect(promotionPrompt(3)).not.toContain('まだ回答が無い');
	});
});

describe('formatJst', () => {
	it('JST の YYYY-MM-DD HH:mm にする', () => {
		expect(formatJst(Date.UTC(2026, 3, 14, 14, 59))).toBe('2026-04-14 23:59');
	});
});
