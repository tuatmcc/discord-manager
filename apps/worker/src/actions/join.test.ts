import { describe, expect, it } from 'vitest';
import { ComponentType } from 'discord-api-types/v10';
import type { StoreApi } from '../store/contract';
import { plainText } from '../discord/components';
import type { DiscordRest } from '../discord/rest';
import type { ActionContext } from './types';
import { APPLY_PATH, memberApply, memberPending } from './join';

type AnyButton = { type: number; label?: string; url?: string; custom_id?: string };

function flatten(nodes: unknown[]): AnyButton[] {
	const found: AnyButton[] = [];
	for (const node of nodes as { type: number; components?: unknown[] }[]) {
		if (node.type === ComponentType.Button) found.push(node as AnyButton);
		if (node.components) found.push(...flatten(node.components));
	}
	return found;
}

function context(origin?: string): ActionContext {
	return {
		origin,
		actor: { id: '111111111111111111', name: 'okazu', isAdmin: false },
		store: {} as StoreApi,
		rest: {} as DiscordRest,
		approval: null,
	};
}

describe('member.apply', () => {
	it('Web フォームの URL を返す（モーダルは開かない）', async () => {
		const result = await memberApply.run(context('https://example.test'), {});
		expect(result.kind).toBe('reply');
		if (result.kind !== 'reply') throw new Error('reply を期待した');
		expect(plainText(result.components)).toContain('https://example.test/apply');
		expect(plainText(result.components)).toContain('Web フォーム');
	});

	it('リンクボタンでフォームを開ける', async () => {
		const result = await memberApply.run(context('https://example.test'), {});
		if (result.kind !== 'reply') throw new Error('reply を期待した');
		const buttons = flatten(result.components);
		expect(buttons).toHaveLength(1);
		expect(buttons[0]?.url).toBe(`https://example.test${APPLY_PATH}`);
		expect(buttons[0]?.label).toBe('入部フォームを開く');
	});

	it('origin が無ければ URL を組み立てずエラーを返す', async () => {
		const result = await memberApply.run(context(), {});
		expect(result).toMatchObject({ kind: 'error', code: 'invalid' });
	});

	it('廃止したモーダル用の action は登録されていない', async () => {
		const { getAction } = await import('./registry');
		for (const id of [
			'member.submit',
			'member.submit.step2',
			'member.submit.step3',
			'member.apply.step2',
			'member.apply.step3',
			'member.apply.cancel',
		]) {
			expect(getAction(id)).toBeUndefined();
		}
	});
});

describe('member.pending', () => {
	it('承認待ちが無ければその旨を返す', async () => {
		const ctx = { ...context(), store: { listPending: async () => [] } as unknown as StoreApi };
		const result = await memberPending.run(ctx, {});
		if (result.kind !== 'reply') throw new Error('reply を期待した');
		expect(plainText(result.components)).toContain('承認待ちの申請はありません');
	});

	it('承認ボタンつきで一覧する', async () => {
		const ctx = {
			...context(),
			store: {
				listPending: async () => [
					{
						id: 'pa_12345678',
						actionId: 'member.register.execute',
						input: {},
						fields: [
							{ label: '申請の種類', value: '入部申請' },
							{ label: '申請者', value: '<@1>' },
							{ label: '表示名', value: 'OKAZU' },
							{ label: '学年', value: '学部1年' },
						],
						summary: '入部申請: <@1>\n学年: 学部1年',
						requestedBy: '111111111111111111',
						requestedAt: 1,
						expiresAt: 2,
						state: 'open' as const,
						resolvedBy: null,
						resolvedAt: null,
					},
				],
			} as unknown as StoreApi,
		};
		const result = await memberPending.run(ctx, {});
		if (result.kind !== 'reply') throw new Error('reply を期待した');
		const body = plainText(result.components);
		expect(body).toContain('承認待ち 1 件');
		expect(body).toContain('**入部申請: <@1>**');
		expect(body).toContain('表示名: OKAZU');
		expect(body).toContain('学年: 学部1年');
		expect(body).not.toContain('申請者');
		expect(body).not.toContain('pa_12345678');
		const buttons = flatten(result.components);
		expect(buttons.map((button) => button.label)).toEqual(['承認', '却下']);
		expect(buttons[0]?.custom_id).toBe('act:pending.approve:pa_12345678');
		expect(buttons[1]?.custom_id).toBe('act:pending.deny:pa_12345678');
		expect(result.data).toMatchObject({
			count: 1,
			pending: [
				{
					id: 'pa_12345678',
					actionId: 'member.register.execute',
					fields: [
						{ label: '申請の種類', value: '入部申請' },
						{ label: '申請者', value: '<@1>' },
						{ label: '表示名', value: 'OKAZU' },
						{ label: '学年', value: '学部1年' },
					],
					requestedBy: '111111111111111111',
					requestedAt: 1,
					expiresAt: 2,
				},
			],
		});
	});

	it('複数件は番号つきで並べ、ボタンの対象が分かるようにする', async () => {
		const item = (id: string, name: string) => ({
			id,
			actionId: 'member.register.execute',
			fields: [{ label: '表示名', value: name }],
			summary: `入部申請: <@1>\n表示名: ${name}`,
			requestedBy: '1',
			requestedAt: 1,
			expiresAt: 2,
			state: 'open' as const,
			resolvedBy: null,
			resolvedAt: null,
		});
		const ctx = {
			...context(),
			store: { listPending: async () => [item('pa_1', 'OKAZU'), item('pa_2', 'TAKO')] } as unknown as StoreApi,
		};
		const result = await memberPending.run(ctx, {});
		if (result.kind !== 'reply') throw new Error('reply を期待した');
		const body = plainText(result.components);
		expect(body).toContain('**1. 入部申請: <@1>**');
		expect(body).toContain('**2. 入部申請: <@1>**');
		expect(flatten(result.components).map((button) => button.label)).toEqual(['承認 #1', '却下 #1', '承認 #2', '却下 #2']);
	});
});
