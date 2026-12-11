import { isGuildId } from '../agent/client';
import type { Actor } from '../actions/types';
import type { GuildAssistant } from './guild-assistant';

const ASSISTANT_PREFIX = 'assistant:';
const ACTOR_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

export type AssistantIdentity = {
	guildId: string;
	actor: Actor;
};

/** ギルドと actor からアシスタントの Durable Object 名を組み立てる（台帳とは別の DO）。 */
export function assistantName(guildId: string, actorId: string): string {
	return `${ASSISTANT_PREFIX}${guildId}:${actorId}`;
}

/** DO の名前からギルドと actor を読み直す。assistant:<guildId>:<actorId> 以外は null。 */
export function parseAssistantName(name: string | undefined): AssistantIdentity | null {
	if (name === undefined || !name.startsWith(ASSISTANT_PREFIX)) return null;
	const rest = name.slice(ASSISTANT_PREFIX.length);
	const separator = rest.indexOf(':');
	if (separator < 0) return null;

	const guildId = rest.slice(0, separator);
	const actorId = rest.slice(separator + 1);
	if (!isGuildId(guildId) || !ACTOR_ID_PATTERN.test(actorId)) return null;

	return { guildId, actor: { id: actorId, name: actorId, isAdmin: true } };
}

/** ギルドと actor からアシスタントの stub を引く。actor ごとに1インスタンス。 */
export function getGuildAssistant(env: Env, guildId: string, actorId: string): GuildAssistant {
	const namespace = env.GUILD_ASSISTANT as unknown as DurableObjectNamespace<GuildAssistant>;
	return namespace.get(namespace.idFromName(assistantName(guildId, actorId))) as unknown as GuildAssistant;
}
