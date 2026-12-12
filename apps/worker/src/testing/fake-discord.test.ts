import { describe, expect, it } from 'vitest';
import { fakeDiscordReply } from './fake-discord';

describe('fakeDiscordReply', () => {
	it('bot 自身のメンバーは /users/@me/guilds/{id}/member だけを受け付ける', () => {
		expect(fakeDiscordReply('GET', '/users/@me/guilds/1/member')).toMatchObject({
			status: 200,
			body: { user: { id: 'sim-bot' }, roles: [] },
		});
		// Discord に存在しないルート。ここが 200 になると同じ取り違えを見逃す。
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
