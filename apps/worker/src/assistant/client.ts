import type { GuildAssistant } from './guild-assistant';

const ASSISTANT_PREFIX = 'assistant:';

/** ギルド ID からアシスタントの Durable Object 名を組み立てる（台帳とは別の DO）。 */
export function assistantName(guildId: string): string {
	return `${ASSISTANT_PREFIX}${guildId}`;
}

/** ギルド ID からアシスタントの stub を引く。1ギルド1インスタンス。 */
export function getGuildAssistant(env: Env, guildId: string): GuildAssistant {
	const namespace = env.GUILD_ASSISTANT as unknown as DurableObjectNamespace<GuildAssistant>;
	return namespace.get(namespace.idFromName(assistantName(guildId))) as unknown as GuildAssistant;
}
