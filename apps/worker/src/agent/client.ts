import type { GuildAgent } from './guild-agent';
import type { GuildAgentApi } from './api';

const GUILD_AGENT_PREFIX = 'guild:';
const GUILD_ID_PATTERN = /^\d{17,20}$/;

/** ギルド ID から Durable Object の名前を組み立てる。 */
export function guildAgentName(guildId: string): string {
	return `${GUILD_AGENT_PREFIX}${guildId}`;
}

/** Discord のスノーフレーク（17-20桁のギルド ID）か。 */
export function isGuildId(value: string): boolean {
	return GUILD_ID_PATTERN.test(value);
}

/** DO の名前からギルド ID を読み直す。guild:<17-20桁> 以外は null。 */
export function parseGuildAgentName(name: string | undefined): string | null {
	if (name === undefined || !name.startsWith(GUILD_AGENT_PREFIX)) return null;
	const guildId = name.slice(GUILD_AGENT_PREFIX.length);
	return isGuildId(guildId) ? guildId : null;
}

/** ギルド ID から台帳の stub を引く。1ギルド1インスタンス。 */
export function getGuildAgent(env: Env, guildId: string): GuildAgentApi {
	// cf の型生成は同じ Worker の DO binding を共用体として推論するため、cloudflare.config.ts の exportName に対応する名前空間に絞る。
	const namespace = env.GUILD_AGENT as DurableObjectNamespace<GuildAgent>;
	return namespace.get(namespace.idFromName(guildAgentName(guildId)));
}
