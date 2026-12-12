import { describe, expect, it } from 'vitest';
import { fakeDiscordReply } from './fake-discord';

describe('fakeDiscordReply', () => {
	it('bot 自身のメンバーは /users/@me の ID で /guilds/{id}/members/{id} から取る', () => {
		expect(fakeDiscordReply('GET', '/users/@me')).toMatchObject({ status: 200, body: { id: 'sim-bot' } });
		expect(fakeDiscordReply('GET', '/guilds/1/members/sim-bot')).toMatchObject({ status: 200, body: { user: { id: 'sim-bot' } } });
	});

	it('bot が使えないルートは 404 にする', () => {
		// Discord は bot トークンに 403 (code 20001) を返す。ここが 200 になると同じ取り違えを見逃す。
		expect(fakeDiscordReply('GET', '/users/@me/guilds/1/member').status).toBe(404);
		expect(fakeDiscordReply('GET', '/guilds/1/members/@me').status).toBe(404);
	});

	it('定義していないルートは 404 にする', () => {
		expect(fakeDiscordReply('GET', '/guilds/1/unknown')).toMatchObject({ status: 404 });
	});

	it('ロールの付与・剥奪は 204 を返す', () => {
		expect(fakeDiscordReply('PUT', '/guilds/1/members/2/roles/3')).toEqual({ status: 204 });
		expect(fakeDiscordReply('DELETE', '/guilds/1/members/2/roles/3')).toEqual({ status: 204 });
	});
});
