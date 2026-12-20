export function getSessionSecret(env: Env): string | undefined {
	return env.SESSION_SECRET || undefined;
}

export function getClientSecret(env: Env): string | null {
	const value = env.DISCORD_CLIENT_SECRET;
	return value || null;
}

export function getDiscordClientId(env: Env): string {
	return env.DISCORD_APPLICATION_ID;
}

export function getDiscordBotToken(env: Env): string | undefined {
	return env.DISCORD_BOT_TOKEN || undefined;
}
