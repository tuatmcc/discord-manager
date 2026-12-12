import type { GuildStoreApi } from './contract';

const GUILD_AGENT_PREFIX = 'guild:';
const GUILD_ID_PATTERN = /^\d{17,20}$/;

export function guildAgentName(guildId: string): string {
	return `${GUILD_AGENT_PREFIX}${guildId}`;
}

export function isGuildId(value: string): boolean {
	return GUILD_ID_PATTERN.test(value);
}

export function parseGuildAgentName(name: string | undefined): string | null {
	if (name === undefined || !name.startsWith(GUILD_AGENT_PREFIX)) return null;
	const guildId = name.slice(GUILD_AGENT_PREFIX.length);
	return isGuildId(guildId) ? guildId : null;
}

export function getGuildStore(env: Env, guildId: string): GuildStoreApi {
	// cf の型生成では DO binding が共用体として推論される。実装クラスを参照せず、素の名前空間から契約の型を参照する。
	const namespace = env.GUILD_AGENT as DurableObjectNamespace;
	return namespace.get(namespace.idFromName(guildAgentName(guildId))) as unknown as GuildStoreApi;
}
