import type { GuildAgent } from './agent/guild-agent';

export type Env = {
	/** ギルド単位の台帳 Durable Object。idFromName(`guild:${guildId}`) で1ギルド1インスタンス。 */
	GUILD_AGENT: DurableObjectNamespace<GuildAgent>;
	DISCORD_APPLICATION_ID: string;
	DISCORD_GUILD_ID: string;
	/** Discord の Ed25519 公開鍵（Developer Portal の Public Key） */
	DISCORD_PUBLIC_KEY: string;
	/** REST 用 bot token。secret で注入する。 */
	DISCORD_BOT_TOKEN: string;
};
