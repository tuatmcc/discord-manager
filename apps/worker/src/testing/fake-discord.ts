/**
 * テストと simulate で使う偽 Discord REST API のルート解決。
 *
 * 定義していないパスは 404 にする。何でも 200 で返すと、存在しない
 * エンドポイント（例: `GET /guilds/{id}/members/@me`）を叩いても気付けない。
 */

export type FakeDiscordRouteFixture = {
	/** GET /guilds/{guildId}/members/{userId} の応答。 */
	member?: unknown;
	/** GET /guilds/{guildId}/roles の応答。 */
	roles?: unknown;
};

export type FakeDiscordReply = {
	status: number;
	body?: unknown;
};

const BOT_MEMBER = { user: { id: 'sim-bot', username: 'simulated bot' }, roles: [] };

export function fakeDiscordReply(method: string, path: string, fixture: FakeDiscordRouteFixture = {}): FakeDiscordReply {
	const pathname = new URL(path, 'http://fake-discord').pathname;

	if (method === 'GET') {
		if (/^\/users\/@me\/guilds\/[^/]+\/member$/.test(pathname)) return { status: 200, body: BOT_MEMBER };
		if (/^\/users\/@me\/guilds$/.test(pathname)) return { status: 200, body: [] };
		// GET では `@me` を受け付けない（Discord も 404 を返す）。ここを許すと取り違えを見逃す。
		const member = /^\/guilds\/[^/]+\/members\/(?!@me$)([^/]+)$/.exec(pathname);
		if (member) return { status: 200, body: fixture.member ?? { user: { id: member[1], username: 'simulated' }, roles: [] } };
		if (/^\/guilds\/[^/]+\/roles$/.test(pathname)) return { status: 200, body: fixture.roles ?? [] };
		if (/^\/guilds\/[^/]+\/channels$/.test(pathname)) return { status: 200, body: [] };
	}

	if (method === 'PUT' || method === 'DELETE') {
		if (/^\/guilds\/[^/]+\/members\/[^/]+\/roles\/[^/]+$/.test(pathname)) return { status: 204 };
	}

	if (method === 'POST') {
		if (/^\/channels\/[^/]+\/messages$/.test(pathname)) return { status: 200, body: { id: 'sim-message' } };
		if (/^\/users\/@me\/channels$/.test(pathname)) return { status: 200, body: { id: 'sim-dm-channel' } };
	}

	if (method === 'PATCH' && /^\/webhooks\/[^/]+\/[^/]+\/messages\/(?:@|%40)original$/.test(pathname)) {
		return { status: 200, body: { id: 'sim-message' } };
	}

	return { status: 404, body: { message: `fake discord: unknown route ${method} ${pathname}`, code: 0 } };
}
