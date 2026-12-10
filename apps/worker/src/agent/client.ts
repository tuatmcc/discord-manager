import type { GuildAgent } from './guild-agent';
import type { GuildAgentApi } from './api';

const GUILD_AGENT_NAME = /^guild:(\d{17,20})$/;

/** ギルド ID から Durable Object の名前を組み立てる。 */
export function guildAgentName(guildId: string): string {
	return `guild:${guildId}`;
}

/** DO の名前からギルド ID を読み直す。guild:<17-20桁> 以外は null。 */
export function parseGuildAgentName(name: string | undefined): string | null {
	if (name === undefined) return null;
	return GUILD_AGENT_NAME.exec(name)?.[1] ?? null;
}

/** ギルド ID から台帳の stub を引く。1ギルド1インスタンス。 */
export function getGuildAgent(env: Env, guildId: string): GuildAgentApi {
	const stub: DurableObjectStub<GuildAgent> = env.GUILD_AGENT.get(env.GUILD_AGENT.idFromName(guildAgentName(guildId)));
	return stub as unknown as GuildAgentApi;
}
