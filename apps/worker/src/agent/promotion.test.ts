import { describe, expect, it } from 'vitest';
import { formatJst, isPromotionTarget, PROMOTION_DEADLINE_MS, promotionOptions, promotionOutcome, promotionPrompt } from './promotion';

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

describe('学年ごとの選択肢', () => {
	it('学部1〜3・修士1 は 進級 / 据え置き / 退部 / その他', () => {
		for (const grade of [1, 2, 3, 5]) {
			expect(promotionOptions(grade).map((option) => option.label)).toEqual([
				'進級した',
				'留年・休学などで学年はそのまま',
				'退部する',
				'その他',
			]);
		}
	});

	it('学部4 は 進学 / 卒業 / 留年 / 退部 / その他', () => {
		expect(promotionOptions(4).map((option) => option.label)).toEqual([
			'大学院に進学（修士1年）',
			'卒業してOB・OG',
			'留年',
			'退部する',
			'その他',
		]);
	});

	it('修士2 は 博士後期へ進学 / 卒業 / 留年 / 退部 / その他', () => {
		expect(promotionOptions(6).map((option) => option.label)).toEqual(['博士後期へ進学', '卒業してOB・OG', '留年', '退部する', 'その他']);
	});

	it('OB/OG・学年不明は選択肢が無い', () => {
		expect(promotionOptions(10)).toEqual([]);
		expect(promotionOptions(7)).toEqual([]);
		expect(promotionOptions(0)).toEqual([]);
	});

	it('ボタンは1行に収まる（5個まで）', () => {
		for (const grade of [1, 4, 5, 6]) expect(promotionOptions(grade).length).toBeLessThanOrEqual(5);
	});
});

describe('回答の反映内容', () => {
	it('学部1〜3 は進級で1つ上がる', () => {
		for (const grade of [1, 2, 3]) {
			expect(promotionOutcome(grade, 'advance')).toEqual({ grade: grade + 1, status: 'active', note: null });
			expect(promotionOutcome(grade, 'stay')).toEqual({ grade, status: 'active', note: null });
		}
	});

	it('修士1 は進級で修士2', () => {
		expect(promotionOutcome(5, 'advance')).toEqual({ grade: 6, status: 'active', note: null });
	});

	it('学部4 の進学は修士1、卒業は OB/OG', () => {
		expect(promotionOutcome(4, 'advance')).toEqual({ grade: 5, status: 'active', note: '大学院に進学' });
		expect(promotionOutcome(4, 'graduate')).toEqual({ grade: 10, status: 'active', note: '卒業' });
		expect(promotionOutcome(4, 'stay')).toEqual({ grade: 4, status: 'active', note: null });
	});

	it('修士2 の博士後期進学も卒業も OB/OG（理由は note に残す）', () => {
		expect(promotionOutcome(6, 'doctor')).toEqual({ grade: 10, status: 'active', note: '博士後期へ進学' });
		expect(promotionOutcome(6, 'graduate')).toEqual({ grade: 10, status: 'active', note: '卒業' });
		expect(promotionOutcome(6, 'stay')).toEqual({ grade: 6, status: 'active', note: null });
	});

	it('退部は学年を変えずに status を落とす', () => {
		for (const grade of [1, 4, 6]) {
			expect(promotionOutcome(grade, 'leave')).toEqual({ grade, status: 'left', note: '退部' });
		}
	});

	it('その学年で使えない選択は null', () => {
		expect(promotionOutcome(1, 'graduate')).toBeNull();
		expect(promotionOutcome(1, 'doctor')).toBeNull();
		expect(promotionOutcome(5, 'graduate')).toBeNull();
		expect(promotionOutcome(6, 'advance')).toBeNull();
		expect(promotionOutcome(4, 'doctor')).toBeNull();
		expect(promotionOutcome(1, 'other')).toBeNull();
	});
});

describe('DM の文面', () => {
	it('学部1〜3 は進級後の学年を添える', () => {
		const body = promotionPrompt(2);
		expect(body).toContain('現在: 学部2年');
		expect(body).toContain('進級したなら 学部3年');
		expect(body).toContain('留年・休学などなら 学部2年のまま');
		expect(body).not.toContain('退部する場合は');
	});

	it('学部4 は進路を聞く', () => {
		const body = promotionPrompt(4);
		expect(body).toContain('今年度の進路を教えてくれ。現在: 学部4年');
		expect(body).toContain('大学院に進学するなら 修士1年');
		expect(body).toContain('卒業するなら OB・OG');
	});

	it('修士1 は修士2への進級を聞く', () => {
		const body = promotionPrompt(5);
		expect(body).toContain('現在: 修士1年');
		expect(body).toContain('進級したなら 修士2年');
	});

	it('修士2 は進学と卒業の行き先を説明する', () => {
		const body = promotionPrompt(6);
		expect(body).toContain('今年度の進路を教えてくれ。現在: 修士2年');
		expect(body).toContain('博士後期へ進学する場合も卒業する場合も OB・OG');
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
