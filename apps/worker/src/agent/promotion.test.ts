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
	it('学部1〜3・修士1 は 合ってる / 違う', () => {
		for (const grade of [1, 2, 3, 5]) {
			expect(promotionOptions(grade).map((option) => option.label)).toEqual(['合ってる', '違う']);
		}
	});

	it('学部4 は 合ってる / 学部4年のまま（留年）/ 卒業してOB・OG / 違う', () => {
		expect(promotionOptions(4).map((option) => option.label)).toEqual(['合ってる', '学部4年のまま（留年）', '卒業してOB・OG', '違う']);
	});

	it('修士2 は 修士2年のまま（留年）/ 卒業してOB・OG / 違う', () => {
		expect(promotionOptions(6).map((option) => option.label)).toEqual(['修士2年のまま（留年）', '卒業してOB・OG', '違う']);
	});

	it('退部のボタンはどの学年にも出さない', () => {
		for (const grade of [1, 2, 3, 4, 5, 6]) {
			expect(promotionOptions(grade).some((option) => option.label.includes('退部'))).toBe(false);
			expect(promotionOptions(grade).some((option) => option.choice === ('leave' as never))).toBe(false);
		}
	});

	it('どの学年にも leave は存在しない（型にも値にも）', () => {
		const grades = [1, 2, 3, 4, 5, 6, 0, 10];
		for (const grade of grades) {
			// 型に無いので、実行時に紛れ込んでも選択肢として出ない
			expect((promotionOptions(grade) as { choice: string }[]).some((option) => option.choice === 'leave')).toBe(false);
			expect((promotionOptions(grade) as { label: string }[]).some((option) => option.label.includes('退部'))).toBe(false);
		}
	});

	it('OB/OG・学年不明は選択肢が無い', () => {
		expect(promotionOptions(10)).toEqual([]);
		expect(promotionOptions(0)).toEqual([]);
	});

	it('合ってる・卒業は primary、留年・違うは secondary', () => {
		expect(promotionOptions(3).find((option) => option.choice === 'confirm')?.style).toBe('primary');
		expect(promotionOptions(3).find((option) => option.choice === 'correct')?.style).toBe('secondary');
		expect(promotionOptions(4).find((option) => option.choice === 'stay')?.style).toBe('secondary');
		expect(promotionOptions(4).find((option) => option.choice === 'graduate')?.style).toBe('primary');
	});
});

describe('提示どおりの回答', () => {
	it('合ってるで1つ上がる', () => {
		for (const grade of [1, 2, 3]) {
			expect(promotionOutcome(grade, 'confirm')).toEqual({ grade: grade + 1, note: null });
		}
		expect(promotionOutcome(5, 'confirm')).toEqual({ grade: 6, note: null });
	});

	it('学部4の合ってるは修士1（大学院に進学）', () => {
		expect(promotionOutcome(4, 'confirm')).toEqual({ grade: 5, note: '大学院に進学' });
	});

	it('留年は学年を変えない', () => {
		expect(promotionOutcome(4, 'stay')).toEqual({ grade: 4, note: '留年' });
		expect(promotionOutcome(6, 'stay')).toEqual({ grade: 6, note: '留年' });
		expect(promotionOutcome(2, 'stay')).toBeNull();
	});

	it('卒業は OB/OG として台帳に残す', () => {
		expect(promotionOutcome(4, 'graduate')).toEqual({ grade: 10, note: '卒業' });
		expect(promotionOutcome(6, 'graduate')).toEqual({ grade: 10, note: '卒業' });
		expect(promotionOutcome(3, 'graduate')).toBeNull();
	});

	it('修士2 に合ってるは無い', () => {
		expect(promotionOutcome(6, 'confirm')).toBeNull();
	});

	it('その他の選択は台帳に反映しない（違うは correctPromotion が扱う）', () => {
		expect(promotionOutcome(2, 'other')).toBeNull();
		expect(promotionOutcome(2, 'correct')).toBeNull();
	});

	it('退部（leave）は全学年で受け付けない', () => {
		for (const grade of [1, 2, 3, 4, 5, 6, 10]) {
			// 型から消えているが、古い custom_id（leave）が届いても台帳は動かさない
			expect(promotionOutcome(grade, 'leave' as never)).toBeNull();
		}
	});

	it('返り値に status（left）は無い（退部はギルド退出の同期だけが行う）', () => {
		for (const grade of [1, 2, 3, 4, 5, 6]) {
			for (const choice of ['confirm', 'stay', 'graduate', 'correct', 'other'] as const) {
				const outcome = promotionOutcome(grade, choice);
				expect(outcome === null || !('status' in outcome)).toBe(true);
			}
		}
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

	it('OB/OG は卒業扱いで受け付ける', () => {
		for (const grade of [1, 3, 4, 5, 6]) expect(isPlausibleCorrection(grade, 10)).toBe(true);
	});

	it('飛び級・戻りは管理者に回す', () => {
		expect(isPlausibleCorrection(2, 5)).toBe(false);
		expect(isPlausibleCorrection(3, 1)).toBe(false);
		expect(isPlausibleCorrection(6, 5)).toBe(false);
	});
});

describe('DM の文面', () => {
	it('学部1〜3 は来年度の学年を提示して合ってるか聞く', () => {
		expect(promotionPrompt(2)).toBe('来年度は 学部3年 になる。合ってるか？');
		expect(promotionPrompt(3)).toContain('来年度は 学部4年 になる');
	});

	it('修士1 は修士2を提示する', () => {
		expect(promotionPrompt(5)).toContain('来年度は 修士2年 になる');
	});

	it('学部4 は大学院進学（修士1）を提示する', () => {
		expect(promotionPrompt(4)).toContain('来年度は 修士1年（大学院に進学） になる。合ってるか？');
	});

	it('修士2 は留年か卒業の2択を提示する', () => {
		expect(promotionPrompt(6)).toBe('来年度は 修士2年のまま（留年）か、卒業して OB・OG だ。');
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
