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

const BOT_USER = { id: 'sim-bot', username: 'simulated bot' };

export function fakeDiscordReply(method: string, path: string, fixture: FakeDiscordRouteFixture = {}): FakeDiscordReply {
	const pathname = new URL(path, 'http://fake-discord').pathname;

	if (method === 'GET') {
		if (pathname === '/users/@me') return { status: 200, body: BOT_USER };
		if (/^\/users\/@me\/guilds$/.test(pathname)) return { status: 200, body: [] };
		// GET では `@me` を受け付けない（Discord も 404 を返す）。
		const member = /^\/guilds\/[^/]+\/members\/(?!@me$)([^/]+)$/.exec(pathname);
		if (member) return { status: 200, body: fixture.member ?? { user: { id: member[1], username: 'simulated' }, roles: [] } };
		if (/^\/guilds\/[^/]+\/roles$/.test(pathname)) return { status: 200, body: fixture.roles ?? [] };
		if (/^\/guilds\/[^/]+\/channels$/.test(pathname)) return { status: 200, body: [] };
		if (/^\/channels\/[^/]+\/messages$/.test(pathname)) return { status: 200, body: [] };
		if (/^\/channels\/[^/]+\/messages\/[^/]+\/reactions\/[^/]+$/.test(pathname)) return { status: 200, body: [] };
		const channelMessage = /^\/channels\/[^/]+\/messages\/([^/]+)$/.exec(pathname);
		if (channelMessage) return { status: 200, body: { id: channelMessage[1] } };
	}

	if (method === 'PUT' || method === 'DELETE') {
		if (/^\/guilds\/[^/]+\/members\/[^/]+\/roles\/[^/]+$/.test(pathname)) return { status: 204 };
	}

	if (method === 'POST') {
		if (/^\/channels\/[^/]+\/messages$/.test(pathname)) return { status: 200, body: { id: 'sim-message' } };
		if (/^\/users\/@me\/channels$/.test(pathname)) return { status: 200, body: { id: 'sim-dm-channel' } };
	}

	if (method === 'PATCH') {
		if (/^\/webhooks\/[^/]+\/[^/]+\/messages\/(?:@|%40)original$/.test(pathname)) {
			return { status: 200, body: { id: 'sim-message' } };
		}
		const channelMessage = /^\/channels\/[^/]+\/messages\/([^/]+)$/.exec(pathname);
		if (channelMessage) return { status: 200, body: { id: channelMessage[1] } };
	}

	return { status: 404, body: { message: `fake discord: unknown route ${method} ${pathname}`, code: 0 } };
}
