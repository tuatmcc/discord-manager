import { resolvePendingAction, runActionWithAudit, type ActionExecutionContext } from '../actions/execute';
import type { ActionDataById, ActionId } from '../actions/ids';
import { errorOutcome, type ActionOutcome } from '../actions/outcome';
import { outcomeOf } from '../actions/outcome-from-reply';
import { logError } from '../discord/errors';

export async function resolvePendingForApi(
	args: ActionExecutionContext,
	verb: 'approve' | 'deny',
	pendingId: string,
): Promise<ActionOutcome> {
	try {
		return outcomeOf(await resolvePendingAction(args, verb, pendingId));
	} catch (error) {
		return dispatchFailure(`pending ${verb} failed for api`, error, { verb, pendingId });
	}
}

export function dispatchActionForApi<K extends ActionId>(
	args: ActionExecutionContext,
	actionId: K,
	input: Record<string, unknown>,
): Promise<ActionOutcome<ActionDataById[K]>>;
export function dispatchActionForApi<T = unknown>(
	args: ActionExecutionContext,
	actionId: string,
	input: Record<string, unknown>,
): Promise<ActionOutcome<T>>;
export async function dispatchActionForApi(
	args: ActionExecutionContext,
	actionId: string,
	input: Record<string, unknown>,
): Promise<ActionOutcome> {
	try {
		const { reply, pending } = await runActionWithAudit(args, actionId, input);
		return outcomeOf(reply, pending);
	} catch (error) {
		return dispatchFailure(`dispatch failed for api: ${actionId}`, error, { actionId });
	}
}

function dispatchFailure(context: string, error: unknown, detail: Record<string, unknown>): ActionOutcome<never> {
	const message = error instanceof Error ? error.message : String(error);
	logError(context, error, detail);
	return errorOutcome(`処理に失敗しました。\n\`${message}\``);
}
