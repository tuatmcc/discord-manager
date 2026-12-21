import { describe, expect, it, vi } from 'vitest';
import type { APIMessage } from 'discord-api-types/v10';
import { plainText } from '../discord/components';
import type { DiscordRest } from '../discord/rest';
import type { StoreApi } from '../store/contract';
import { messageGet, messageReactions } from './message';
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

function context(
	options: {
		error?: { status?: number } | Error;
		message?: APIMessage;
		reactionError?: { status?: number } | Error;
		reactionUsers?: unknown[];
	} = {},
) {
	const getChannelMessage = vi.fn(async () => {
		if (options.error) throw options.error;
		return options.message ?? rawMessage();
	});
	const getChannelMessageReactionUsers = vi.fn(async () => {
		if (options.reactionError) throw options.reactionError;
		return options.reactionUsers ?? [];
	});
	const store = {} as unknown as StoreApi;
	const rest = { getChannelMessage, getChannelMessageReactionUsers } as unknown as DiscordRest;
	const ctx: ActionContext = { actor: { id: 'admin', name: 'admin', isAdmin: true }, store, rest, approval: null };
	return { ctx, getChannelMessage, getChannelMessageReactionUsers };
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

describe('message.reactions', () => {
	it('リアクションしたユーザーを取得条件付きで返す', async () => {
		const { ctx, getChannelMessageReactionUsers } = context({
			reactionUsers: [
				{ id: '555555555555555555', username: 'okazu', global_name: 'OKAZU', bot: false },
				{ id: '666666666666666666', username: 'helper', bot: true },
			],
		});

		const result = await messageReactions.run(ctx, {
			channelId: CHANNEL_ID,
			messageId: MESSAGE_ID,
			emoji: '<a:party:777777777777777777>',
			after: '444444444444444444',
			limit: 50,
			type: 'burst',
		});

		expect(getChannelMessageReactionUsers).toHaveBeenCalledWith(CHANNEL_ID, MESSAGE_ID, 'party:777777777777777777', {
			after: '444444444444444444',
			limit: 50,
			type: 1,
		});
		expect(result.kind).toBe('reply');
		if (result.kind !== 'reply') return;
		expect(result.data).toEqual({
			channelId: CHANNEL_ID,
			messageId: MESSAGE_ID,
			emoji: 'party:777777777777777777',
			users: [
				{ id: '555555555555555555', username: 'okazu', displayName: 'OKAZU', bot: false },
				{ id: '666666666666666666', username: 'helper', displayName: 'helper', bot: true },
			],
		});
		const text = result.kind === 'reply' ? plainText(result.components) : '';
		expect(text).toContain('<@555555555555555555> OKAZU');
		expect(text).toContain('<@666666666666666666> helper (bot)');
	});

	it('Unicode 絵文字はそのまま渡し、リアクションが無ければその旨を返す', async () => {
		const { ctx, getChannelMessageReactionUsers } = context({ reactionUsers: [] });

		const result = await messageReactions.run(ctx, { channelId: CHANNEL_ID, messageId: MESSAGE_ID, emoji: '👍' });

		expect(getChannelMessageReactionUsers).toHaveBeenCalledWith(CHANNEL_ID, MESSAGE_ID, '👍', {});
		expect(result.kind).toBe('reply');
		expect(plainText(result.kind === 'reply' ? result.components : [])).toContain('リアクションはありません');
	});

	it('見つからなければ invalid、権限が無ければ forbidden、絵文字が不正なら invalid、その他は unavailable を返す', async () => {
		const input = { channelId: CHANNEL_ID, messageId: MESSAGE_ID, emoji: '👍' };
		expect(await messageReactions.run(context({ reactionError: { status: 404 } }).ctx, input)).toMatchObject({
			kind: 'error',
			code: 'invalid',
		});
		expect(await messageReactions.run(context({ reactionError: { status: 403 } }).ctx, input)).toMatchObject({
			kind: 'error',
			code: 'forbidden',
		});
		expect(await messageReactions.run(context({ reactionError: { status: 400 } }).ctx, input)).toMatchObject({
			kind: 'error',
			code: 'invalid',
		});
		expect(await messageReactions.run(context({ reactionError: new Error('boom') }).ctx, input)).toMatchObject({
			kind: 'error',
			code: 'unavailable',
		});
	});
});
