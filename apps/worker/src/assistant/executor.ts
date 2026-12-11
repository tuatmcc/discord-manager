import { getGuildAgent } from '../agent/client';
import { plainText } from '../discord/components';
import { DiscordRest } from '../discord/rest';
import { runActionWithAudit } from '../interactions/dispatch';
import type { AssistantActionExecutor } from './tools';

/**
 * action の実行経路。dispatcher に流すので、権限・zod・承認フロー・監査は
 * スラッシュコマンドや dashboard と同じものがそのまま効く。
 */
export function createActionExecutor(options: { env: Env; rest?: DiscordRest }): AssistantActionExecutor {
	return async (actionId, input, run) => {
		const { reply, pending } = await runActionWithAudit(
			{
				env: options.env,
				guildId: run.guildId,
				actor: run.actor,
				ledger: getGuildAgent(options.env, run.guildId),
				rest: options.rest ?? new DiscordRest({ token: options.env.DISCORD_BOT_TOKEN }),
			},
			actionId,
			input,
		);
		const text = reply.kind === 'modal' ? 'モーダルは返せない。' : plainText(reply.components);
		const pendingId = pending?.id ?? null;
		return {
			text: pendingId === null ? text : `承認待ちに積んだ。この操作はまだ実行していない。承認されるまで結果は出ない。\n\n${text}`,
			ok: reply.kind === 'reply' && pendingId === null,
			pendingId,
		};
	};
}
