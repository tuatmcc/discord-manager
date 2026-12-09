import { describe, expect, it } from 'vitest';
import { authorizeUrl, exchangeCode, fetchGuildIds, fetchUser, isGuildAdmin } from './discord-oauth';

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

	it('参加しているギルドの ID を引く（guilds スコープ）', async () => {
		const { fetcher, calls } = fakeFetcher(() => json([{ id: '1' }, { id: '2' }, { name: 'no id' }]));
		const guilds = await fetchGuildIds('at', fetcher);
		expect([...guilds].sort()).toEqual(['1', '2']);
		const call = calls[0];
		expect(call?.url).toBe('https://discord.com/api/v10/users/@me/guilds');
		expect((call?.init?.headers as Record<string, string> | undefined)?.Authorization).toBe('Bearer at');
	});

	it('code をトークンに交換し、ユーザーを引く', async () => {
		const { fetcher, calls } = fakeFetcher((call) => {
			if (call.url.endsWith('/oauth2/token')) return json({ access_token: 'at' });
			return json({ id: 'u1', username: 'okazu', global_name: 'OKAZU' });
		});
		const token = await exchangeCode(config, 'code-1', fetcher);
		expect(token).toBe('at');
		const body = calls[0]?.init?.body;
		expect(typeof body === 'string' ? body : '').toContain('grant_type=authorization_code');

		const user = await fetchUser(token, fetcher);
		expect(user).toEqual({ id: 'u1', username: 'okazu', globalName: 'OKAZU' });
		expect(calls[1]?.init?.headers).toMatchObject({ Authorization: 'Bearer at' });
	});

	it('交換に失敗したら OAuthError', async () => {
		const { fetcher } = fakeFetcher(() => new Response('bad', { status: 400 }));
		await expect(exchangeCode(config, 'code', fetcher)).rejects.toThrow(/token exchange failed/);
	});

	it('ギルドのオーナーは管理者', async () => {
		const { fetcher } = fakeFetcher(() => json({ owner_id: 'u1' }));
		expect(await isGuildAdmin({ botToken: 'bot', guildId: 'g', userId: 'u1', fetcher })).toBe(true);
	});

	it('ADMINISTRATOR を持つロールがあれば管理者', async () => {
		const { fetcher } = fakeFetcher((call) => {
			if (call.url.endsWith('/guilds/g')) return json({ owner_id: 'owner' });
			if (call.url.endsWith('/guilds/g/members/u1')) return json({ roles: ['r1', 'r2'] });
			return json([
				{ id: 'r1', permissions: '1024' },
				{ id: 'r2', permissions: String(1n << 3n) },
			]);
		});
		expect(await isGuildAdmin({ botToken: 'bot', guildId: 'g', userId: 'u1', fetcher })).toBe(true);
	});

	it('管理者ロールが無ければ false', async () => {
		const { fetcher } = fakeFetcher((call) => {
			if (call.url.endsWith('/guilds/g')) return json({ owner_id: 'owner' });
			if (call.url.endsWith('/guilds/g/members/u1')) return json({ roles: ['r1'] });
			return json([{ id: 'r1', permissions: '1024' }]);
		});
		expect(await isGuildAdmin({ botToken: 'bot', guildId: 'g', userId: 'u1', fetcher })).toBe(false);
	});

	it('ギルドに居ない人は false', async () => {
		const { fetcher } = fakeFetcher((call) => {
			if (call.url.endsWith('/guilds/g')) return json({ owner_id: 'owner' });
			return json({ message: 'Unknown Member' }, 404);
		});
		expect(await isGuildAdmin({ botToken: 'bot', guildId: 'g', userId: 'u1', fetcher })).toBe(false);
	});
});
