import { describe, expect, it, vi } from 'vitest';
import type { PendingAction } from '../domain/types';
import { plainText } from './components';
import type { DiscordRest } from './rest';
import { deliverPendingApproval, notifyPendingApproval } from './pending-notification';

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

	it('見出しに含まれる申請の種類と申請者は項目として繰り返さない', async () => {
		const text = await notifiedText(
			pending({
				summary: '入部申請: <@1>',
				fields: [
					{ label: '申請の種類', value: '入部申請' },
					{ label: '申請者', value: '<@1>' },
					{ label: '表示名', value: 'OKAZU' },
					{ label: '学年', value: '学部4年' },
				],
			}),
		);

		expect(text).toContain('**入部申請: <@1>**');
		expect(text.match(/入部申請/g)).toHaveLength(1);
		expect(text.match(/<@1>/g)).toHaveLength(1);
		expect(text).toContain('**表示名**\nOKAZU');
	});
});

describe('deliverPendingApproval', () => {
	it('承認チャンネルが設定されていれば通知して送信メッセージを記録する', async () => {
		const sendMessage = vi.fn<DiscordRest['sendMessage']>(async () => ({ id: 'm1' }));
		const recordPendingApprovalMessage = vi.fn(async () => {});
		const rest = { sendMessage } as unknown as DiscordRest;
		const store = {
			getSettings: async () => ({ approvalChannelId: 'c1' }),
			recordPendingApprovalMessage,
		};

		await deliverPendingApproval({ store, rest, pending: pending({}), footer: '承認すると登録されます。' });

		expect(sendMessage).toHaveBeenCalledTimes(1);
		expect(sendMessage.mock.calls[0]?.[0]).toBe('c1');
		expect(JSON.stringify(sendMessage.mock.calls[0]?.[1])).toContain('承認すると登録されます。');
		expect(recordPendingApprovalMessage).toHaveBeenCalledWith('pa_1', { channelId: 'c1', messageId: 'm1' });
	});

	it('承認チャンネルが未設定なら何もしない', async () => {
		const sendMessage = vi.fn<DiscordRest['sendMessage']>(async () => ({ id: 'm1' }));
		const recordPendingApprovalMessage = vi.fn(async () => {});
		const store = {
			getSettings: async () => ({ approvalChannelId: null }),
			recordPendingApprovalMessage,
		};

		await deliverPendingApproval({ store, rest: { sendMessage } as unknown as DiscordRest, pending: pending({}) });

		expect(sendMessage).not.toHaveBeenCalled();
		expect(recordPendingApprovalMessage).not.toHaveBeenCalled();
	});

	it('通知に失敗したらログを出して握りつぶし、記録しない', async () => {
		const log = vi.spyOn(console, 'error').mockImplementation(() => {});
		const sendMessage = vi.fn<DiscordRest['sendMessage']>(async () => {
			throw new Error('send failed');
		});
		const recordPendingApprovalMessage = vi.fn(async () => {});
		const store = {
			getSettings: async () => ({ approvalChannelId: 'c1' }),
			recordPendingApprovalMessage,
		};

		await expect(
			deliverPendingApproval({ store, rest: { sendMessage } as unknown as DiscordRest, pending: pending({}) }),
		).resolves.toBeUndefined();

		expect(log).toHaveBeenCalled();
		expect(recordPendingApprovalMessage).not.toHaveBeenCalled();
		log.mockRestore();
	});
});
