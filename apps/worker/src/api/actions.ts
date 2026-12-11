import { resolvePendingAction, runActionWithAudit, type ActionExecutionContext } from '../actions/execute';
import type { ActionErrorCode } from '../actions/types';
import { plainText } from '../discord/components';

/**
 * 承認・却下を API（dashboard）から行うための入口。
 *
 * 表示は Components v2 ではなく素のテキストで返す。Discord に何も送らないので、
 * dashboard から承認してもギルドに通知は飛ばない。
 */
export async function resolvePendingForApi(
	args: ActionExecutionContext,
	verb: 'approve' | 'deny',
	pendingId: string,
): Promise<{ ok: boolean; message: string; code: ActionErrorCode | null }> {
	try {
		const reply = await resolvePendingAction(args, verb, pendingId);
		return {
			ok: reply.kind !== 'error',
			message: reply.kind === 'modal' ? 'モーダルは返せない。' : plainText(reply.components),
			code: reply.kind === 'error' ? reply.code : null,
		};
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		console.error('pending resolve failed for api', { verb, pendingId, message });
		return { ok: false, message: `処理に失敗した。\n\`${message}\``, code: null };
	}
}

export async function dispatchActionForApi(
	args: ActionExecutionContext,
	actionId: string,
	input: Record<string, unknown>,
): Promise<{ ok: boolean; message: string; pendingId: string | null; code: ActionErrorCode | null }> {
	try {
		const { reply, pending } = await runActionWithAudit(args, actionId, input);
		return {
			ok: reply.kind === 'reply',
			message: reply.kind === 'modal' ? 'モーダルは返せない。' : plainText(reply.components),
			pendingId: pending?.id ?? null,
			code: reply.kind === 'error' ? reply.code : null,
		};
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		console.error('dispatch failed for api', { actionId, message });
		return { ok: false, message: `処理に失敗した。\n\`${message}\``, pendingId: null, code: null };
	}
}
