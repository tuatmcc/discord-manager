import { isGuildId } from '../agent/client';
import type { Actor } from '../actions/types';
import type { GuildAssistant } from './guild-assistant';

const ASSISTANT_PREFIX = 'assistant:';
const ACTOR_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

export type AssistantIdentity = {
	guildId: string;
	actor: Actor;
};

export function assistantName(guildId: string, actorId: string): string {
	return `${ASSISTANT_PREFIX}${guildId}:${actorId}`;
}

/** assistant:<guildId>:<actorId> 以外は null。 */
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

export function getGuildAssistant(env: Env, guildId: string, actorId: string): GuildAssistant {
	const namespace = env.GUILD_ASSISTANT as unknown as DurableObjectNamespace<GuildAssistant>;
	return namespace.get(namespace.idFromName(assistantName(guildId, actorId))) as unknown as GuildAssistant;
}
