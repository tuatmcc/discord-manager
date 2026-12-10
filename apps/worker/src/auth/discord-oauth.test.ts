import { describe, expect, it } from 'vitest';
import { authorizeUrl, exchangeCode, fetchUser, fetchUserGuilds, isGuildMember } from './discord-oauth';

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
		expect(url.searchParams.get('scope')).toBe('identify guilds');
		expect(url.searchParams.get('state')).toBe('state-1');
		expect(url.searchParams.get('redirect_uri')).toBe(config.redirectUri);
		// 初回ログインを壊すので prompt は付けない。
		expect(url.searchParams.has('prompt')).toBe(false);
	});

	it('同意画面を出し直したいときは prompt=consent を付ける', () => {
		const url = new URL(authorizeUrl(config, 'state-1', { promptConsent: true }));
		expect(url.searchParams.get('prompt')).toBe('consent');
		expect(url.searchParams.get('scope')).toBe('identify guilds');
	});

	it('参加しているギルドを権限つきで引く（guilds スコープ）', async () => {
		const { fetcher, calls } = fakeFetcher(() =>
			json([
				{ id: '1', name: 'a', owner: false, permissions: '0' },
				{ id: '2', name: 'b', owner: true, permissions: '8' },
				{ name: 'no id' },
			]),
		);
		const guilds = await fetchUserGuilds('at', fetcher);
		expect(guilds).toEqual([
			{ id: '1', name: 'a', permissions: '0', owner: false },
			{ id: '2', name: 'b', permissions: '8', owner: true },
		]);
		const call = calls[0];
		expect(call?.url.startsWith('https://discord.com/api/v10/users/@me/guilds')).toBe(true);
		expect(call?.url).toContain('limit=200');
		// with_counts は付けない（権限しか要らない）
		expect(call?.url).not.toContain('with_counts');
		expect((call?.init?.headers as Record<string, string> | undefined)?.Authorization).toBe('Bearer at');
	});

	it('200件を超えるギルドは after でページングする', async () => {
		const first = Array.from({ length: 200 }, (_, index) => ({ id: String(1000 + index), name: 'g', permissions: '0', owner: false }));
		const second = [{ id: '9999', name: 'last', permissions: '0', owner: false }];
		let call = 0;
		const { fetcher, calls } = fakeFetcher(() => {
			call += 1;
			return call === 1 ? json(first) : json(second);
		});
		const guilds = await fetchUserGuilds('at', fetcher);
		expect(guilds).toHaveLength(201);
		expect(guilds.at(-1)?.id).toBe('9999');
		expect(calls[1]?.url).toContain('after=1199');
	});

	it('配列以外が返ったらエラーにする（未参加と同一視しない）', async () => {
		const { fetcher } = fakeFetcher(() => json({ message: '401: Unauthorized', code: 0 }, 200));
		await expect(fetchUserGuilds('at', fetcher)).rejects.toThrow(/non-array/);
	});

	it('bot トークンでメンバーか確認できる（404 は未参加）', async () => {
		const present = await isGuildMember({
			botToken: 'bot',
			guildId: 'g',
			userId: 'u1',
			fetcher: fakeFetcher(() => json({ user: { id: 'u1' } })).fetcher,
		});
		expect(present).toBe(true);

		const missing = await isGuildMember({
			botToken: 'bot',
			guildId: 'g',
			userId: 'u1',
			fetcher: fakeFetcher(() => new Response('Unknown Member', { status: 404 })).fetcher,
		});
		expect(missing).toBe(false);
	});

	it('code をトークンに交換し、ユーザーを引く', async () => {
		const { fetcher, calls } = fakeFetcher((call) => {
			if (call.url.endsWith('/oauth2/token')) return json({ access_token: 'at' });
			return json({ id: 'u1', username: 'okazu', global_name: 'OKAZU' });
		});
		const token = await exchangeCode(config, 'code-1', fetcher);
		expect(token.accessToken).toBe('at');
		const body = calls[0]?.init?.body;
		expect(typeof body === 'string' ? body : '').toContain('grant_type=authorization_code');

		const user = await fetchUser(token.accessToken, fetcher);
		expect(user).toEqual({ id: 'u1', username: 'okazu', globalName: 'OKAZU' });
		expect(calls[1]?.init?.headers).toMatchObject({ Authorization: 'Bearer at' });
	});

	it('付与されたスコープを返す（guilds の有無を見る）', async () => {
		const { fetcher } = fakeFetcher(() => json({ access_token: 'at', scope: 'identify guilds' }));
		await expect(exchangeCode(config, 'code', fetcher)).resolves.toEqual({ accessToken: 'at', scopes: ['identify', 'guilds'] });
	});

	it('交換に失敗したら OAuthError', async () => {
		const { fetcher } = fakeFetcher(() => new Response('bad', { status: 400 }));
		await expect(exchangeCode(config, 'code', fetcher)).rejects.toThrow(/token exchange failed/);
	});
});
