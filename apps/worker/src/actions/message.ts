import { z } from 'zod';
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
