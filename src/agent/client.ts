import type { Env } from '../env';
import type { GuildAgent } from './guild-agent';
import type { GuildAgentApi } from './api';

/** ギルド ID から台帳の stub を引く。1ギルド1インスタンス。 */
export function getGuildAgent(env: Env, guildId: string): GuildAgentApi {
	const stub: DurableObjectStub<GuildAgent> = env.GUILD_AGENT.get(env.GUILD_AGENT.idFromName(`guild:${guildId}`));
	return stub as unknown as GuildAgentApi;
}
