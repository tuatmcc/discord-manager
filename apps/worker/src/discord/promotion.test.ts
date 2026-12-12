import { describe, expect, it } from 'vitest';
import { ButtonStyle, ComponentType } from 'discord-api-types/v10';
import type { PromotionCampaign, PromotionTarget } from '../domain/types';
import { plainText } from './components';
import { promotionDmComponents, promotionDmMessage } from './promotion';

const CAMPAIGN: PromotionCampaign = {
	fiscalYear: 2026,
	startedAt: 1,
	deadlineAt: Date.UTC(2026, 3, 14, 14, 59),
	closedAt: null,
	origin: 'https://example.com',
};

type AnyComponent = { type: number; components?: AnyComponent[]; label?: string; style?: number; url?: string };

function flatten(components: unknown[]): AnyComponent[] {
	const found: AnyComponent[] = [];
	for (const component of components as AnyComponent[]) {
		found.push(component);
		if (component.components) found.push(...flatten(component.components as unknown[]));
	}
	return found;
}

function target(gradeFrom: number, gradeTo: number): PromotionTarget {
	return {
		fiscalYear: 2026,
		discordId: '111111111111111111',
		gradeFrom,
		dmState: 'sent',
		dmError: null,
		answeredAt: 1,
		choice: 'auto',
		note: null,
		gradeTo,
	};
}

describe('一括進級の DM', () => {
	it('進級前後と更新リンクを伝える', () => {
		const view = promotionDmComponents(CAMPAIGN, target(2, 3));
		const body = plainText(view);
		expect(body).toContain('MCC 学年更新（2026年度）');
		expect(body).toContain('学部2年 → 学部3年 に更新した。');
		expect(body).toContain('https://example.com/apply');
		expect(body).toContain('受付の目安: 2026-04-14 23:59（JST）');
	});

	it('更新フォームへのリンクボタンを付ける', () => {
		const buttons = flatten(promotionDmComponents(CAMPAIGN, target(2, 3))).filter((component) => component.type === ComponentType.Button);
		expect(buttons).toHaveLength(1);
		expect(buttons[0]).toMatchObject({ style: ButtonStyle.Link, url: 'https://example.com/apply', label: '登録情報を更新する' });
	});

	it('修士2年は OB/OG として報告する', () => {
		expect(plainText(promotionDmComponents(CAMPAIGN, target(6, 10)))).toContain('修士2年 → OB・OG に更新した。');
	});

	it('origin が無い古いキャンペーンではリンクを出さない', () => {
		const legacy = { ...CAMPAIGN, origin: null };
		const view = promotionDmComponents(legacy, target(2, 3));
		expect(plainText(view)).not.toContain('/apply');
		expect(flatten(view).some((component) => component.type === ComponentType.Button)).toBe(false);
	});

	it('メッセージは Components v2 で組む（DM でも ephemeral を付けない）', () => {
		const message = promotionDmMessage(CAMPAIGN, target(3, 4));
		expect(message.flags).toBe(1 << 15);
		expect('content' in message).toBe(false);
	});
});
