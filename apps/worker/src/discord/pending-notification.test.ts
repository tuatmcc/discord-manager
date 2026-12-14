import { describe, expect, it, vi } from 'vitest';
import type { PendingAction } from '../domain/types';
import { plainText } from './components';
import type { DiscordRest } from './rest';
import { notifyPendingApproval } from './pending-notification';

function pending(overrides: Partial<PendingAction>): PendingAction {
	return {
		id: 'pa_1',
		actionId: 'member.register.execute',
		input: {},
		inputSignature: null,
		fields: [],
		summary: '入部申請: <@1>',
		requestedBy: '1',
		requestedAt: 1,
		expiresAt: 2,
		state: 'open',
		resolvedBy: null,
		resolvedAt: null,
		...overrides,
	};
}

async function notifiedText(item: PendingAction): Promise<string> {
	const sendMessage = vi.fn<DiscordRest['sendMessage']>(async () => ({ id: 'm1' }));
	await notifyPendingApproval({ channelId: 'c1', rest: { sendMessage } as unknown as DiscordRest, pending: item });
	const message = sendMessage.mock.calls[0]?.[1] as { components: Parameters<typeof plainText>[0] } | undefined;
	return plainText(message?.components ?? []);
}

describe('承認依頼の通知', () => {
	it('送信したメッセージの id を返す', async () => {
		const sendMessage = vi.fn<DiscordRest['sendMessage']>(async () => ({ id: 'm1' }));
		const result = await notifyPendingApproval({ channelId: 'c1', rest: { sendMessage } as unknown as DiscordRest, pending: pending({}) });

		expect(result).toEqual({ id: 'm1' });
	});

	it('入部申請は旧形式の個人情報の項目名を送らない', async () => {
		const text = await notifiedText(
			pending({
				input: { profile: { full_name: '岡図 太郎' } },
				fields: [
					{ label: '表示名', value: 'OKAZU' },
					{ label: '学年', value: '学部4年' },
					{ label: '個人情報', value: '本名 / 学籍番号' },
				],
			}),
		);

		expect(text).toContain('**表示名**\nOKAZU');
		expect(text).not.toContain('個人情報');
	});

	it('登録リセットの個人情報の件数は送る', async () => {
		const text = await notifiedText(
			pending({
				actionId: 'member.reset.execute',
				summary: '登録のリセット: <@1>',
				fields: [
					{ label: '対象', value: '<@1>' },
					{ label: '個人情報', value: '9 項目' },
				],
			}),
		);

		expect(text).toContain('**個人情報**\n9 項目');
	});
});
