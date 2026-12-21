import { describe, expect, it, vi } from 'vitest';
import type { APIMessage } from 'discord-api-types/v10';
import { plainText } from '../discord/components';
import type { DiscordRest } from '../discord/rest';
import type { StoreApi } from '../store/contract';
import { messageGet } from './message';
import type { ActionContext } from './types';

const CHANNEL_ID = '111111111111111111';
const MESSAGE_ID = '444444444444444444';

function rawMessage(): APIMessage {
	return {
		id: MESSAGE_ID,
		channel_id: CHANNEL_ID,
		author: { id: '555555555555555555', username: 'okazu', global_name: 'OKAZU', bot: false },
		content: 'こんにちは',
		timestamp: '2026-12-22T00:00:00.000Z',
		edited_timestamp: '2026-12-22T01:00:00.000Z',
		reactions: [
			{ count: 2, me: true, emoji: { id: null, name: '👍' } },
			{ count: 1, me: false, emoji: { id: '666666666666666666', name: 'party', animated: true } },
		],
		attachments: [
			{
				id: '777777777777777777',
				filename: 'image.png',
				url: 'https://cdn.discordapp.com/attachments/1/2/image.png',
				content_type: 'image/png',
				size: 1234,
			},
		],
		embeds: [{ title: '埋め込み' }],
		message_reference: { message_id: '888888888888888888' },
		pinned: true,
	} as unknown as APIMessage;
}

function context(options: { error?: { status?: number } | Error; message?: APIMessage } = {}) {
	const getChannelMessage = vi.fn(async () => {
		if (options.error) throw options.error;
		return options.message ?? rawMessage();
	});
	const store = {} as unknown as StoreApi;
	const rest = { getChannelMessage } as unknown as DiscordRest;
	const ctx: ActionContext = { actor: { id: 'admin', name: 'admin', isAdmin: true }, store, rest, approval: null };
	return { ctx, getChannelMessage };
}

describe('message.get', () => {
	it('リアクション等を含むメッセージを data 付きで返す', async () => {
		const { ctx, getChannelMessage } = context();

		const result = await messageGet.run(ctx, { channelId: CHANNEL_ID, messageId: MESSAGE_ID });

		expect(getChannelMessage).toHaveBeenCalledWith(CHANNEL_ID, MESSAGE_ID);
		expect(result.kind).toBe('reply');
		if (result.kind !== 'reply') return;
		expect(result.data).toEqual({
			message: {
				id: MESSAGE_ID,
				channelId: CHANNEL_ID,
				author: { id: '555555555555555555', username: 'okazu', displayName: 'OKAZU', bot: false },
				content: 'こんにちは',
				timestamp: '2026-12-22T00:00:00.000Z',
				editedTimestamp: '2026-12-22T01:00:00.000Z',
				reactions: [
					{ emoji: '👍', count: 2, me: true },
					{ emoji: '<a:party:666666666666666666>', count: 1, me: false },
				],
				attachments: [
					{
						id: '777777777777777777',
						filename: 'image.png',
						url: 'https://cdn.discordapp.com/attachments/1/2/image.png',
						contentType: 'image/png',
						size: 1234,
					},
				],
				embeds: [{ title: '埋め込み' }],
				replyTo: '888888888888888888',
				pinned: true,
			},
		});
		const text = result.kind === 'reply' ? plainText(result.components) : '';
		expect(text).toContain('👍 2');
		expect(text).toContain('<a:party:666666666666666666> 1');
		expect(text).toContain('返信先: 888888888888888888');
		expect(text).toContain('添付: image.png');
	});

	it('見つからなければ invalid、権限が無ければ forbidden、その他は unavailable を返す', async () => {
		expect(await messageGet.run(context({ error: { status: 404 } }).ctx, { channelId: CHANNEL_ID, messageId: MESSAGE_ID })).toMatchObject({
			kind: 'error',
			code: 'invalid',
		});
		expect(await messageGet.run(context({ error: { status: 403 } }).ctx, { channelId: CHANNEL_ID, messageId: MESSAGE_ID })).toMatchObject({
			kind: 'error',
			code: 'forbidden',
		});
		expect(await messageGet.run(context({ error: new Error('boom') }).ctx, { channelId: CHANNEL_ID, messageId: MESSAGE_ID })).toMatchObject(
			{
				kind: 'error',
				code: 'unavailable',
			},
		);
	});
});
