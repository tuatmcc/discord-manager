import { describe, expect, it } from 'vitest';
import { ButtonStyle, ComponentType } from 'discord-api-types/v10';
import type { PromotionCampaign, PromotionTarget } from '../agent/types';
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
	it('学部1〜3 は 進級 / 据え置き / 退部 / その他', () => {
		const view = promotionDmComponents(CAMPAIGN, target(2));
		expect(buttons(view).map((button) => button.label)).toEqual(['進級した', '留年・休学などで学年はそのまま', '退部する', 'その他']);
		const body = plainText(view);
		expect(body).toContain('MCC 進級の確認（2026年度）');
		expect(body).toContain('現在: 学部2年');
		expect(body).toContain('進級したなら 学部3年');
		expect(body).toContain('回答期限: 2026-04-14 23:59（JST）');
	});

	it('学部4 は 進学 / 卒業 / 留年 / 退部 / その他 を1行に並べる', () => {
		const view = promotionDmComponents(CAMPAIGN, target(4));
		expect(buttons(view).map((button) => button.label)).toEqual([
			'大学院に進学（修士1年）',
			'卒業してOB・OG',
			'留年',
			'退部する',
			'その他',
		]);
		expect(rows(view)).toHaveLength(1);
		expect(plainText(view)).toContain('大学院に進学するなら 修士1年');
	});

	it('修士2 は 博士後期へ進学 / 卒業 / 留年 / 退部 / その他', () => {
		const view = promotionDmComponents(CAMPAIGN, target(6));
		expect(buttons(view).map((button) => button.label)).toEqual(['博士後期へ進学', '卒業してOB・OG', '留年', '退部する', 'その他']);
		expect(rows(view)).toHaveLength(1);
	});

	it('ボタンに年度と選択を載せ、その他はモーダルへ回す', () => {
		const found = buttons(promotionDmComponents(CAMPAIGN, target(4)));
		expect(found.map((button) => button.custom_id)).toEqual([
			'act:promotion.answer:2026:advance',
			'act:promotion.answer:2026:graduate',
			'act:promotion.answer:2026:stay',
			'act:promotion.answer:2026:leave',
			'act:promotion.other:2026',
		]);
		expect(found.find((button) => button.label === '退部する')?.style).toBe(ButtonStyle.Danger);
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
