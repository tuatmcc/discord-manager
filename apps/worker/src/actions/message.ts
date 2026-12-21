import { ReactionType } from 'discord-api-types/v10';
import { z } from 'zod';
import { container, separator, text, truncate } from '../discord/components';
import { describeMessage, messageView, reactionUserView } from '../discord/messages';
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

/** `message.get` が返す `<:name:id>` / `<a:name:id>` も Discord API の `name:id` に直す。 */
function reactionEmojiParam(emoji: string): string {
	const trimmed = emoji.trim();
	const custom = /^<a?:([^:>]+):(\d+)>$/.exec(trimmed);
	return custom ? `${custom[1]}:${custom[2]}` : trimmed;
}

export const messageGet = defineAction({
	id: ACTION_IDS.messageGet,
	description: 'メッセージを1件取得する',
	guidance:
		'読み取り専用。チャンネルとメッセージ ID を指定してメッセージを1件取得する。' +
		'リアクション（絵文字・件数・自分が押したか）・添付ファイル・埋め込み・返信先を含む。' +
		'結果は data.message でも返る。',
	permission: 'admin',
	surfaces: { mcp: true },
	readOnly: true,
	input: z.object({
		channelId: snowflakeId.describe('メッセージがあるチャンネル ID'),
		messageId: snowflakeId.describe('取得するメッセージ ID'),
	}),
	async run(ctx, input) {
		let rawMessage;
		try {
			rawMessage = await ctx.rest.getChannelMessage(input.channelId, input.messageId);
		} catch (error) {
			const status = (error as { status?: unknown }).status;
			if (status === 404) {
				return errorReply('invalid', `チャンネル ${input.channelId} またはメッセージ ${input.messageId} が見つかりません。`);
			}
			if (status === 403) {
				return errorReply(
					'forbidden',
					`チャンネル ${input.channelId} のメッセージを閲覧できません。bot に閲覧権限があるか確認してください。`,
				);
			}
			logError('message get: failed to fetch message', error, { channelId: input.channelId, messageId: input.messageId });
			return errorReply('unavailable', 'Discord からメッセージを取得できませんでした。時間をおいてもう一度試してください。');
		}

		const message = messageView(rawMessage);
		return reply(describeMessage(message), { message });
	},
});

export const messageReactions = defineAction({
	id: ACTION_IDS.messageReactions,
	description: 'メッセージのリアクションを押したユーザー一覧を取得する',
	guidance:
		'読み取り専用。指定したメッセージの絵文字ごとのリアクションを押したユーザーを取得する（1〜100人、省略時は25人）。' +
		'emoji は Unicode 絵文字か、`name:id` / `<:name:id>` / `<a:name:id>` の形式（message.get の reactions[].emoji をそのまま渡せる）。' +
		'after に最後に取得したユーザー ID を渡すと続きを取得できる。' +
		'結果は data.users でも返る。',
	permission: 'admin',
	surfaces: { mcp: true },
	readOnly: true,
	input: z.object({
		channelId: snowflakeId.describe('メッセージがあるチャンネル ID'),
		messageId: snowflakeId.describe('リアクションを取得するメッセージ ID'),
		emoji: z.string().trim().min(1).describe('リアクションの絵文字（Unicode 絵文字か name:id 形式）'),
		after: snowflakeId.optional().describe('このユーザー ID より後のリアクションを取得する'),
		limit: z.number().int().min(1).max(100).optional().describe('取得するユーザー数（1〜100、省略時は25）'),
		type: z.enum(['normal', 'burst']).optional().describe('リアクションの種類（省略時は normal）'),
	}),
	async run(ctx, input) {
		const emoji = reactionEmojiParam(input.emoji);
		let rawUsers;
		try {
			rawUsers = await ctx.rest.getChannelMessageReactionUsers(input.channelId, input.messageId, emoji, {
				...(input.after === undefined ? {} : { after: input.after }),
				...(input.limit === undefined ? {} : { limit: input.limit }),
				...(input.type === undefined ? {} : { type: input.type === 'burst' ? ReactionType.Burst : ReactionType.Normal }),
			});
		} catch (error) {
			const status = (error as { status?: unknown }).status;
			if (status === 404) {
				return errorReply('invalid', `チャンネル ${input.channelId} またはメッセージ ${input.messageId} が見つかりません。`);
			}
			if (status === 403) {
				return errorReply(
					'forbidden',
					`チャンネル ${input.channelId} のメッセージを閲覧できません。bot に閲覧権限があるか確認してください。`,
				);
			}
			if (status === 400) {
				return errorReply('invalid', `絵文字「${input.emoji}」のリアクションを取得できません。絵文字の形式を確認してください。`);
			}
			logError('message reactions: failed to fetch reaction users', error, {
				channelId: input.channelId,
				messageId: input.messageId,
			});
			return errorReply('unavailable', 'Discord からリアクションを取得できませんでした。時間をおいてもう一度試してください。');
		}

		const users = rawUsers.map(reactionUserView);
		const data = { channelId: input.channelId, messageId: input.messageId, emoji, users };
		if (users.length === 0) return reply(`メッセージ ${input.messageId} の ${input.emoji} リアクションはありません。`, data);
		const body = [
			`**メッセージ ${input.messageId} の ${input.emoji} リアクション ${users.length} 人**`,
			...users.map((user) => `- <@${user.id}> ${user.displayName}${user.bot ? ' (bot)' : ''}`),
		].join('\n');
		return reply(body, data);
	},
});
