import type { Actor } from '../actions/types';
import type { Assistant } from './assistant';

const ASSISTANT_PREFIX = 'assistant:';
const ACTOR_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

export type AssistantIdentity = {
	actor: Actor;
};

export function assistantName(actorId: string): string {
	return `${ASSISTANT_PREFIX}${actorId}`;
}

export function parseAssistantName(name: string | undefined): AssistantIdentity | null {
	if (name === undefined || !name.startsWith(ASSISTANT_PREFIX)) return null;
	const actorId = name.slice(ASSISTANT_PREFIX.length);
	if (!ACTOR_ID_PATTERN.test(actorId)) return null;
	return { actor: { id: actorId, name: actorId, isAdmin: true } };
}

export function getAssistant(env: Env, actorId: string): Assistant {
	const namespace = env.ASSISTANT as unknown as DurableObjectNamespace<Assistant>;
	return namespace.get(namespace.idFromName(assistantName(actorId))) as unknown as Assistant;
}
