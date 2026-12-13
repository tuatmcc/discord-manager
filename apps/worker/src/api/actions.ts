import { resolvePendingAction, runActionWithAudit, type ActionExecutionContext } from '../actions/execute';
import { errorOutcome, type ActionOutcome } from '../actions/outcome';
import { outcomeOf } from '../actions/outcome-from-reply';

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

export async function dispatchActionForApi<T = unknown>(
	args: ActionExecutionContext,
	actionId: string,
	input: Record<string, unknown>,
): Promise<ActionOutcome<T>> {
	try {
		const { reply, pending } = await runActionWithAudit(args, actionId, input);
		return outcomeOf<T>(reply, pending);
	} catch (error) {
		return dispatchFailure(`dispatch failed for api: ${actionId}`, error, { actionId });
	}
}

function dispatchFailure(context: string, error: unknown, detail: Record<string, unknown>): ActionOutcome<never> {
	const message = error instanceof Error ? error.message : String(error);
	console.error(context, { ...detail, message });
	return errorOutcome(`処理に失敗しました。\n\`${message}\``);
}
