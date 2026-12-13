import { getStore } from '../store/client';
import { discordRestFor, type DiscordRest } from '../discord/rest';
import { runActionWithAudit } from '../actions/execute';
import { outcomeOf } from '../actions/outcome-from-reply';
import type { AssistantActionExecutor } from './tools';

export function createActionExecutor(options: { env: Env; rest?: DiscordRest }): AssistantActionExecutor {
	return async (actionId, input, run) => {
		const { reply, pending } = await runActionWithAudit(
			{
				actor: run.actor,
				store: getStore(options.env),
				rest: options.rest ?? discordRestFor(options.env),
			},
			actionId,
			input,
		);
		const outcome = outcomeOf(reply, pending);
		const text =
			outcome.status === 'pending'
				? `承認待ちに追加しました。この操作はまだ実行されていません。承認されるまで結果は出ません。\n\n${outcome.message}`
				: outcome.message;
		return { text, ok: outcome.status === 'done', pendingId: outcome.pendingId };
	};
}
