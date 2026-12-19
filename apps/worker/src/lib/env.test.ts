import { describe, expect, it } from 'vitest';
import { getClientSecret, getDiscordBotToken, getDiscordClientId, getSessionSecret, NOT_CONFIGURED } from './env';

function env(values: Record<string, string | undefined>): Env {
	return values as unknown as Env;
}

describe('env', () => {
	it('getClientSecret は未設定・空・プレースホルダを null として扱う', () => {
		expect(getClientSecret(env({}))).toBeNull();
		expect(getClientSecret(env({ DISCORD_CLIENT_SECRET: '' }))).toBeNull();
		expect(getClientSecret(env({ DISCORD_CLIENT_SECRET: NOT_CONFIGURED }))).toBeNull();
		expect(getClientSecret(env({ DISCORD_CLIENT_SECRET: 'secret' }))).toBe('secret');
	});

	it('getSessionSecret は未設定・空を undefined として扱う', () => {
		expect(getSessionSecret(env({}))).toBeUndefined();
		expect(getSessionSecret(env({ SESSION_SECRET: '' }))).toBeUndefined();
		expect(getSessionSecret(env({ SESSION_SECRET: 'secret' }))).toBe('secret');
	});

	it('getDiscordClientId と getDiscordBotToken は設定値を返す', () => {
		expect(getDiscordClientId(env({ DISCORD_APPLICATION_ID: 'app' }))).toBe('app');
		expect(getDiscordBotToken(env({}))).toBeUndefined();
		expect(getDiscordBotToken(env({ DISCORD_BOT_TOKEN: 'bot' }))).toBe('bot');
	});
});
