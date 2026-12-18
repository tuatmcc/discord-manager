export const DISCORD_API_BASE = 'https://discord.com/api/v10';

export function discordApiBaseFor(env: { DISCORD_API_BASE?: string }): string {
	return env.DISCORD_API_BASE || DISCORD_API_BASE;
}
