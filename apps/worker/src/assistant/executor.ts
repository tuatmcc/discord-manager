import { getGuildStore } from '../guild-store/client';
import { plainText } from '../discord/components';
import { discordRestFor, type DiscordRest } from '../discord/rest';
import { runActionWithAudit } from '../actions/execute';
import type { AssistantActionExecutor } from './tools';

export function createActionExecutor(options: { env: Env; rest?: DiscordRest }): AssistantActionExecutor {
	return async (actionId, input, run) => {
		const { reply, pending } = await runActionWithAudit(
			{
				env: options.env,
				guildId: run.guildId,
				actor: run.actor,
				guildStore: getGuildStore(options.env, run.guildId),
				rest: options.rest ?? discordRestFor(options.env),
			},
			actionId,
			input,
		);
		const text = reply.kind === 'modal' ? 'モーダルは返せません。' : plainText(reply.components);
		const pendingId = pending?.id ?? null;
		return {
			text:
				pendingId === null ? text : `承認待ちに追加しました。この操作はまだ実行されていません。承認されるまで結果は出ません。\n\n${text}`,
			ok: reply.kind === 'reply' && pendingId === null,
			pendingId,
		};
	};
}
