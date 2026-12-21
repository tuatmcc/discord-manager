import { z } from 'zod';
import { container, separator, text, truncate } from '../discord/components';
import { logError } from '../discord/errors';
import { notifyPendingApproval } from '../discord/pending-notification';
import { ACTION_IDS } from './ids';
import { defineAction } from './registry';
import { resolvePendingAction } from './runtime';
import type { ActionErrorCode, Reply } from './types';

const pendingIdInput = z.object({
	id: z.string().min(1).describe('承認待ち ID（member.pending の data.pending[].id）'),
});

function reply(body: string, data?: unknown): Reply {
	return data === undefined
		? { kind: 'reply', components: [container([text(truncate(body))]), separator()] }
		: { kind: 'reply', components: [container([text(truncate(body))]), separator()], data };
}

function errorReply(code: ActionErrorCode, body: string): Reply {
	return { kind: 'error', code, components: [container([text(truncate(body))]), separator()] };
}

export const pendingApprove = defineAction({
	id: ACTION_IDS.pendingApprove,
	description: '承認待ちの申請を承認して実行する',
	guidance:
		'指定した承認待ち（member.pending の data.pending[].id）を承認し、申請された操作を実行する。管理者のみ。' +
		'すでに処理済みの申請は conflict、期限切れや作成後に形式が変わった申請は実行せずに expired になる。' +
		'元に戻せない操作や時間のかかる操作（一括進級など）が含まれるため、member.pending の内容を確認してから呼ぶこと。',
	permission: 'admin',
	surfaces: { mcp: true },
	destructive: true,
	selfAudited: true,
	input: pendingIdInput,
	async run(ctx, input) {
		return resolvePendingAction(ctx, 'approve', input.id);
	},
});

export const pendingDeny = defineAction({
	id: ACTION_IDS.pendingDeny,
	description: '承認待ちの申請を却下する',
	guidance:
		'指定した承認待ち（member.pending の data.pending[].id）を却下する。管理者のみ。' +
		'申請された操作は実行されない。すでに処理済み・期限切れの申請は conflict になる。',
	permission: 'admin',
	surfaces: { mcp: true },
	destructive: true,
	selfAudited: true,
	input: pendingIdInput,
	async run(ctx, input) {
		return resolvePendingAction(ctx, 'deny', input.id);
	},
});

export const pendingNotify = defineAction({
	id: ACTION_IDS.pendingNotify,
	description: '承認待ちの承認依頼を通知先チャンネルに再送する',
	guidance:
		'指定した承認待ち（member.pending の data.pending[].id）の承認依頼を、設定された承認待ち通知チャンネルにもう一度送る。管理者のみ。' +
		'通知先が未設定・申請が開いていない・Discord に送信できない場合はエラーになる。',
	permission: 'admin',
	surfaces: { mcp: true },
	input: pendingIdInput,
	async run(ctx, input) {
		const pending = await ctx.store.getPending(input.id);
		if (!pending) return errorReply('invalid', '対象の申請が見つかりません。');
		if (pending.state !== 'open') return errorReply('conflict', '承認待ちの申請ではありません。');

		const channelId = (await ctx.store.getSettings()).approvalChannelId;
		if (channelId === null) {
			return errorReply('invalid', '承認依頼の通知先が設定されていません。設定ページでチャンネルを選んでください。');
		}
		try {
			const message = await notifyPendingApproval({ channelId, rest: ctx.rest, pending });
			await ctx.store.recordPendingApprovalMessage(pending.id, { channelId, messageId: message.id });
		} catch (error) {
			logError('pending notify failed', error, { pendingId: pending.id });
			return errorReply('unavailable', 'Discord に送信できませんでした。bot がそのチャンネルに送信できるか確認してください。');
		}
		return reply('承認依頼を送り直しました。', { id: pending.id });
	},
});
