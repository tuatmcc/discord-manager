import { z } from 'zod';
import { channelViews } from '../discord/channels';
import { container, separator, text, truncate } from '../discord/components';
import { describeMessage, messageView } from '../discord/messages';
import { logError } from '../discord/errors';
import { ACTION_IDS } from './ids';
import { defineAction } from './registry';
import type { ActionErrorCode, Reply } from './types';

const snowflakeId = z.string().regex(/^\d{17,20}$/, 'Discord の ID の形式が正しくありません');

function reply(body: string, data?: unknown): Reply {
	return data === undefined
		? { kind: 'reply', components: [container([text(truncate(body))]), separator()] }
		: { kind: 'reply', components: [container([text(truncate(body))]), separator()], data };
}

function errorReply(code: ActionErrorCode, body: string): Reply {
	return { kind: 'error', code, components: [container([text(truncate(body))]), separator()] };
}

function discordStatus(error: unknown): number | null {
	const status = (error as { status?: unknown }).status;
	return typeof status === 'number' ? status : null;
}

export const channelList = defineAction({
	id: ACTION_IDS.channelList,
	description: 'Discord サーバーのチャンネル一覧を取得する',
	guidance:
		'読み取り専用。Discord のチャンネル一覧を取得し、ID・名前・種類・親カテゴリ・位置・トピックを返す。スレッドは含まない。' +
		'結果は data.channels でも返る。',
	permission: 'admin',
	surfaces: { mcp: true },
	readOnly: true,
	input: z.object({}),
	async run(ctx) {
		let channels;
		try {
			channels = channelViews(await ctx.rest.getGuildChannels());
		} catch (error) {
			logError('channel list: failed to fetch guild channels', error);
			return errorReply('unavailable', 'Discord からチャンネル一覧を取得できませんでした。時間をおいてもう一度試してください。');
		}

		const data = { channels };
		if (channels.length === 0) return reply('チャンネルはありません。', data);
		const body = [
			`**チャンネル ${channels.length} 件**`,
			...channels.map((channel) => `- <#${channel.id}> ${channel.name} (${channel.type})`),
		].join('\n');
		return reply(body, data);
	},
});

export const channelMessages = defineAction({
	id: ACTION_IDS.channelMessages,
	description: 'チャンネルのメッセージ一覧を取得する',
	guidance:
		'読み取り専用。指定したチャンネルのメッセージを新しい順に取得する（1〜100件、省略時は50件）。' +
		'before / after / around で取得範囲をずらせる。リアクション・添付ファイル・埋め込み・返信先も含む。' +
		'結果は data.messages でも返る。',
	permission: 'admin',
	surfaces: { mcp: true },
	readOnly: true,
	input: z.object({
		channelId: snowflakeId.describe('メッセージを取得するチャンネル ID'),
		limit: z.number().int().min(1).max(100).optional().describe('取得するメッセージ数（1〜100、省略時は50）'),
		before: snowflakeId.optional().describe('このメッセージ ID より古いメッセージを取得する'),
		after: snowflakeId.optional().describe('このメッセージ ID より新しいメッセージを取得する'),
		around: snowflakeId.optional().describe('このメッセージ ID の前後を取得する'),
	}),
	async run(ctx, input) {
		let rawMessages;
		try {
			rawMessages = await ctx.rest.getChannelMessages(input.channelId, {
				limit: input.limit,
				before: input.before,
				after: input.after,
				around: input.around,
			});
		} catch (error) {
			const status = discordStatus(error);
			if (status === 404) {
				return errorReply('invalid', `チャンネル ${input.channelId} が見つかりません。`);
			}
			if (status === 403) {
				return errorReply('forbidden', `チャンネル ${input.channelId} を閲覧できません。bot に閲覧権限があるか確認してください。`);
			}
			logError('channel messages: failed to fetch messages', error, { channelId: input.channelId });
			return errorReply('unavailable', 'Discord からメッセージを取得できませんでした。時間をおいてもう一度試してください。');
		}

		const messages = rawMessages.map(messageView);
		const data = { channelId: input.channelId, messages };
		if (messages.length === 0) return reply(`<#${input.channelId}> にメッセージはありません。`, data);
		const body = [`**<#${input.channelId}> のメッセージ ${messages.length} 件（新しい順）**`, ...messages.map(describeMessage)].join('\n');
		return reply(body, data);
	},
});
