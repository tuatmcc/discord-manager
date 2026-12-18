import { describe, expect, it } from 'vitest';
import { authorizeUrl, discordAvatarUrl, exchangeCode, fetchUser } from './discord-oauth';

const config = { clientId: 'app', clientSecret: 'sec', redirectUri: 'https://example.com/auth/callback' };

type Call = { url: string; init?: RequestInit };

function fakeFetcher(handler: (call: Call) => Response | Promise<Response>) {
	const calls: Call[] = [];
	const fetcher = (async (input: RequestInfo | URL, init?: RequestInit) => {
		const call = { url: input instanceof Request ? input.url : String(input), init };
		calls.push(call);
		return handler(call);
	}) as unknown as typeof fetch;
	return { fetcher, calls };
}

function json(body: unknown, status = 200): Response {
	return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

describe('Discord OAuth', () => {
	it('認可 URL に必要なパラメータが入る', () => {
		const url = new URL(authorizeUrl(config, 'state-1'));
		expect(url.origin + url.pathname).toBe('https://discord.com/oauth2/authorize');
		expect(url.searchParams.get('client_id')).toBe('app');
		expect(url.searchParams.get('response_type')).toBe('code');
		expect(url.searchParams.get('scope')).toBe('identify');
		expect(url.searchParams.get('state')).toBe('state-1');
		expect(url.searchParams.get('redirect_uri')).toBe(config.redirectUri);
		expect(url.searchParams.has('prompt')).toBe(false);
	});

	it('同意画面を出し直したいときは prompt=consent を付ける', () => {
		const url = new URL(authorizeUrl(config, 'state-1', { promptConsent: true }));
		expect(url.searchParams.get('prompt')).toBe('consent');
		expect(url.searchParams.get('scope')).toBe('identify');
	});

	it('code をトークンに交換し、ユーザーを引く', async () => {
		const { fetcher, calls } = fakeFetcher((call) => {
			if (call.url.endsWith('/oauth2/token')) return json({ access_token: 'at' });
			return json({ id: 'u1', username: 'okazu', global_name: 'OKAZU', avatar: 'abc123' });
		});
		const token = await exchangeCode(config, 'code-1', { fetcher });
		expect(token.accessToken).toBe('at');
		const body = calls[0]?.init?.body;
		expect(typeof body === 'string' ? body : '').toContain('grant_type=authorization_code');

		const user = await fetchUser(token.accessToken, { fetcher });
		expect(user).toEqual({ id: 'u1', username: 'okazu', globalName: 'OKAZU', avatar: 'abc123' });
		expect(calls[1]?.init?.headers).toMatchObject({ Authorization: 'Bearer at' });
	});

	it('apiBase の差し替えをトークン交換とユーザー取得の両方に使う', async () => {
		const { fetcher, calls } = fakeFetcher((call) => {
			if (call.url.endsWith('/oauth2/token')) return json({ access_token: 'at' });
			return json({ id: 'u1', username: 'okazu' });
		});
		await exchangeCode({ ...config, apiBase: 'http://127.0.0.1:8788' }, 'code-1', { fetcher });
		await fetchUser('at', { fetcher, apiBase: 'http://127.0.0.1:8788' });
		expect(calls.map((call) => call.url)).toEqual(['http://127.0.0.1:8788/oauth2/token', 'http://127.0.0.1:8788/users/@me']);
	});

	it('アバター URL は静止画・アニメーション・未設定を区別する', () => {
		expect(discordAvatarUrl('123456789012345678', 'hash')).toBe('https://cdn.discordapp.com/avatars/123456789012345678/hash.png?size=64');
		expect(discordAvatarUrl('123456789012345678', 'a_hash')).toBe(
			'https://cdn.discordapp.com/avatars/123456789012345678/a_hash.gif?size=64',
		);
		expect(discordAvatarUrl('0', null)).toBe('https://cdn.discordapp.com/embed/avatars/0.png');
		expect(discordAvatarUrl('not-a-snowflake', null)).toBe('https://cdn.discordapp.com/embed/avatars/0.png');
	});

	it('交換に失敗したら OAuthError', async () => {
		const { fetcher } = fakeFetcher(() => new Response('bad', { status: 400 }));
		await expect(exchangeCode(config, 'code', { fetcher })).rejects.toThrow(/token exchange failed/);
	});
});
