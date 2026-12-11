import { describe, expect, it } from 'vitest';
import { ComponentType } from 'discord-api-types/v10';
import type { PromotionCampaign, PromotionTarget } from '../domain/types';
import { plainText } from './components';
import { promotionDmComponents, promotionDmMessage } from './promotion';

const CAMPAIGN: PromotionCampaign = {
	fiscalYear: 2026,
	startedAt: 1,
	deadlineAt: Date.UTC(2026, 3, 14, 14, 59),
	closedAt: null,
};

function target(grade: number): PromotionTarget {
	return {
		fiscalYear: 2026,
		discordId: '111111111111111111',
		gradeFrom: grade,
		dmState: 'sent',
		dmError: null,
		reminders: 0,
		answeredAt: null,
		choice: null,
		note: null,
		gradeTo: null,
	};
}

type AnyComponent = { type: number; components?: AnyComponent[]; label?: string; style?: number; custom_id?: string };

/** 深さを問わずボタンを集める。 */
function buttons(components: unknown[]): AnyComponent[] {
	const found: AnyComponent[] = [];
	for (const component of components as AnyComponent[]) {
		if (component.type === ComponentType.Button) found.push(component);
		if (component.components) found.push(...buttons(component.components as unknown[]));
	}
	return found;
}

function rows(components: unknown[]): AnyComponent[] {
	return (components as AnyComponent[])
		.flatMap((component) => component.components ?? [])
		.filter((child) => child.type === ComponentType.ActionRow);
}

describe('進級確認の DM', () => {
	it('学部1〜3 は来年度を提示して 合ってる / 違う', () => {
		const view = promotionDmComponents(CAMPAIGN, target(2));
		expect(buttons(view).map((button) => button.label)).toEqual(['合ってる', '違う']);
		const body = plainText(view);
		expect(body).toContain('MCC 進級の確認（2026年度）');
		expect(body).toContain('来年度は 学部3年 になる。合ってるか？');
		expect(body).toContain('回答期限: 2026-04-14 23:59（JST）');
	});

	it('学部4 は 合ってる / 留年 / 卒業 / 違う の4つ', () => {
		const view = promotionDmComponents(CAMPAIGN, target(4));
		expect(buttons(view).map((button) => button.label)).toEqual(['合ってる', '学部4年のまま（留年）', '卒業してOB・OG', '違う']);
		expect(rows(view)).toHaveLength(1);
		expect(plainText(view)).toContain('来年度は 修士1年（大学院に進学） になる。合ってるか？');
	});

	it('修士2 は 留年 / 卒業 / 違う の3つ', () => {
		const view = promotionDmComponents(CAMPAIGN, target(6));
		expect(buttons(view).map((button) => button.label)).toEqual(['修士2年のまま（留年）', '卒業してOB・OG', '違う']);
		expect(rows(view)).toHaveLength(1);
		expect(plainText(view)).toContain('来年度は 修士2年のまま（留年）か、卒業して OB・OG だ。');
	});

	it('ボタンに年度と選択を載せ、違うはモーダルへ回す', () => {
		const found = buttons(promotionDmComponents(CAMPAIGN, target(4)));
		expect(found.map((button) => button.custom_id)).toEqual([
			'act:promotion.answer:2026:confirm',
			'act:promotion.answer:2026:stay',
			'act:promotion.answer:2026:graduate',
			'act:promotion.correct:2026',
		]);
	});

	it('どの学年にも 退部 は出さない', () => {
		for (const grade of [1, 3, 4, 5, 6]) {
			const found = buttons(promotionDmComponents(CAMPAIGN, target(grade)));
			expect(found.some((button) => (button.label ?? '').includes('退部'))).toBe(false);
		}
	});

	it('リマインドは本文に未回答であることを添える', () => {
		const body = plainText(promotionDmComponents(CAMPAIGN, target(5), { reminder: true }));
		expect(body).toContain('リマインド');
		expect(body).toContain('まだ回答が無い');
	});

	it('メッセージは Components v2 で組む（DM でも ephemeral を付けない）', () => {
		const message = promotionDmMessage(CAMPAIGN, target(3));
		expect(message.flags).toBe(1 << 15);
		expect('content' in message).toBe(false);
	});
});
