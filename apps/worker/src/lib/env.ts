/** 未設定をデプロイ可能にするためのプレースホルダ。この値なら未設定として扱う。 */
export const NOT_CONFIGURED = 'not-configured';

export function getSessionSecret(env: Env): string | undefined {
	return env.SESSION_SECRET || undefined;
}

export function getClientSecret(env: Env): string | null {
	const value = env.DISCORD_CLIENT_SECRET;
	return !value || value === NOT_CONFIGURED ? null : value;
}

export function getDiscordClientId(env: Env): string {
	return env.DISCORD_APPLICATION_ID;
}

export function getDiscordBotToken(env: Env): string | undefined {
	return env.DISCORD_BOT_TOKEN || undefined;
}
