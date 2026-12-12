import { describe, expect, it } from 'vitest';
import { ComponentType } from 'discord-api-types/v10';
import type { GuildStoreApi } from '../guild-store/contract';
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
		env: {} as Env,
		guildId: 'g',
		origin,
		actor: { id: '111111111111111111', name: 'okazu', isAdmin: false },
		guildStore: {} as GuildStoreApi,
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

	it('origin が無ければ本番の URL を使う', async () => {
		const result = await memberApply.run(context(), {});
		if (result.kind !== 'reply') throw new Error('reply を期待した');
		expect(flatten(result.components)[0]?.url).toBe('https://discord-manager.tuatmcc-com.workers.dev/apply');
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
		const ctx = { ...context(), guildStore: { listPending: async () => [] } as unknown as GuildStoreApi };
		const result = await memberPending.run(ctx, {});
		if (result.kind !== 'reply') throw new Error('reply を期待した');
		expect(plainText(result.components)).toContain('承認待ちの申請はありません');
	});

	it('承認ボタンつきで一覧する', async () => {
		const ctx = {
			...context(),
			guildStore: {
				listPending: async () => [
					{
						id: 'pa_12345678',
						actionId: 'member.register.execute',
						input: {},
						fields: [],
						summary: '入部申請: <@1>\n学年: 学部1年',
						requestedBy: '111111111111111111',
						requestedAt: 1,
						expiresAt: 2,
						state: 'open' as const,
						resolvedBy: null,
						resolvedAt: null,
					},
				],
			} as unknown as GuildStoreApi,
		};
		const result = await memberPending.run(ctx, {});
		if (result.kind !== 'reply') throw new Error('reply を期待した');
		expect(plainText(result.components)).toContain('承認待ち 1 件');
		expect(flatten(result.components)[0]?.custom_id).toBe('act:pending.approve:pa_12345678');
	});
});
