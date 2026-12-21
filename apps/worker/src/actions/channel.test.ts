import { describe, expect, it, vi } from 'vitest';
import { ChannelType, type APIMessage, type RESTGetAPIGuildChannelsResult } from 'discord-api-types/v10';
import { plainText } from '../discord/components';
import type { DiscordRest } from '../discord/rest';
import type { StoreApi } from '../store/contract';
import { channelList, channelMessages } from './channel';
import type { ActionContext, ActionResult } from './types';

const CHANNEL_ID = '111111111111111111';
const CHANNEL_B = '222222222222222222';
const CATEGORY_ID = '333333333333333333';
const MESSAGE_ID = '444444444444444444';

const channels: RESTGetAPIGuildChannelsResult = [
	{ id: CHANNEL_B, type: ChannelType.GuildVoice, name: 'ボイス', position: 2, parent_id: CATEGORY_ID },
	{ id: CHANNEL_ID, type: ChannelType.GuildText, name: '雑談', position: 1, parent_id: CATEGORY_ID, topic: '話題' },
	{ id: CATEGORY_ID, type: ChannelType.GuildCategory, name: 'カテゴリ', position: 0 },
] as unknown as RESTGetAPIGuildChannelsResult;

function rawMessage(overrides: Record<string, unknown> = {}): APIMessage {
	return {
		id: MESSAGE_ID,
		channel_id: CHANNEL_ID,
		author: { id: '555555555555555555', username: 'okazu', global_name: 'OKAZU', bot: false },
		content: 'こんにちは',
		timestamp: '2026-12-22T00:00:00.000Z',
		edited_timestamp: null,
		reactions: [{ count: 2, me: true, emoji: { id: null, name: '👍' } }],
		attachments: [],
		embeds: [],
		message_reference: null,
		pinned: false,
		...overrides,
	} as unknown as APIMessage;
}

function replyText(result: ActionResult): string {
	if (result.kind === 'modal' || result.kind === 'pending') throw new Error('reply か error を期待した');
	return plainText(result.components);
}

function context(options: { channelsError?: Error; messagesError?: { status?: number } | Error; messages?: APIMessage[] } = {}) {
	const getGuildChannels = vi.fn(async () => {
		if (options.channelsError) throw options.channelsError;
		return channels;
	});
	const getChannelMessages = vi.fn(async () => {
		if (options.messagesError) throw options.messagesError;
		return options.messages ?? [];
	});
	const store = {} as unknown as StoreApi;
	const rest = { getGuildChannels, getChannelMessages } as unknown as DiscordRest;
	const ctx: ActionContext = { actor: { id: 'admin', name: 'admin', isAdmin: true }, store, rest, approval: null };
	return { ctx, getGuildChannels, getChannelMessages };
}

describe('channel.list', () => {
	it('チャンネル一覧を位置順に正規化して data 付きで返す', async () => {
		const { ctx } = context();

		const result = await channelList.run(ctx, {});

		expect(result.kind).toBe('reply');
		if (result.kind !== 'reply') return;
		expect(result.data).toEqual({
			channels: [
				{ id: CATEGORY_ID, name: 'カテゴリ', type: 'category', parentId: null, position: 0, topic: null },
				{ id: CHANNEL_ID, name: '雑談', type: 'text', parentId: CATEGORY_ID, position: 1, topic: '話題' },
				{ id: CHANNEL_B, name: 'ボイス', type: 'voice', parentId: CATEGORY_ID, position: 2, topic: null },
			],
		});
		expect(replyText(result)).toContain(`<#${CHANNEL_ID}> 雑談 (text)`);
	});

	it('取得に失敗したら unavailable を返す', async () => {
		const { ctx } = context({ channelsError: new Error('boom') });

		const result = await channelList.run(ctx, {});

		expect(result).toMatchObject({ kind: 'error', code: 'unavailable' });
	});
});

describe('channel.messages', () => {
	it('取得条件を Discord に渡し、メッセージを data 付きで返す', async () => {
		const { ctx, getChannelMessages } = context({ messages: [rawMessage()] });

		const result = await channelMessages.run(ctx, { channelId: CHANNEL_ID, limit: 10, before: MESSAGE_ID });

		expect(getChannelMessages).toHaveBeenCalledWith(CHANNEL_ID, {
			limit: 10,
			before: MESSAGE_ID,
			after: undefined,
			around: undefined,
		});
		expect(result.kind).toBe('reply');
		if (result.kind !== 'reply') return;
		expect(result.data).toEqual({
			channelId: CHANNEL_ID,
			messages: [
				{
					id: MESSAGE_ID,
					channelId: CHANNEL_ID,
					author: { id: '555555555555555555', username: 'okazu', displayName: 'OKAZU', bot: false },
					content: 'こんにちは',
					timestamp: '2026-12-22T00:00:00.000Z',
					editedTimestamp: null,
					reactions: [{ emoji: '👍', count: 2, me: true }],
					attachments: [],
					embeds: [],
					replyTo: null,
					pinned: false,
				},
			],
		});
		expect(replyText(result)).toContain('こんにちは');
		expect(replyText(result)).toContain('👍 2');
	});

	it('メッセージが無ければその旨を返す', async () => {
		const { ctx } = context({ messages: [] });

		const result = await channelMessages.run(ctx, { channelId: CHANNEL_ID });

		expect(result.kind).toBe('reply');
		expect(replyText(result)).toContain('メッセージはありません');
	});

	it('チャンネルが見つからなければ invalid、権限が無ければ forbidden を返す', async () => {
		const missing = await channelMessages.run(context({ messagesError: { status: 404 } }).ctx, { channelId: CHANNEL_ID });
		expect(missing).toMatchObject({ kind: 'error', code: 'invalid' });

		const forbidden = await channelMessages.run(context({ messagesError: { status: 403 } }).ctx, { channelId: CHANNEL_ID });
		expect(forbidden).toMatchObject({ kind: 'error', code: 'forbidden' });
	});

	it('その他の失敗は unavailable を返す', async () => {
		const result = await channelMessages.run(context({ messagesError: new Error('boom') }).ctx, { channelId: CHANNEL_ID });

		expect(result).toMatchObject({ kind: 'error', code: 'unavailable' });
	});
});
