import { describe, expect, it } from 'vitest';
import { authorizeUrl, exchangeCode, fetchGuildIds, fetchUser, isGuildManager, isGuildMember } from './discord-oauth';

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

	it('参加しているギルドの ID を引く（guilds スコープ）', async () => {
		const { fetcher, calls } = fakeFetcher(() =>
			json([
				{ id: '1', name: 'a', owner: false, permissions: '0' },
				{ id: '2', name: 'b', owner: false, permissions: '0' },
				{ name: 'no id' },
			]),
		);
		const guilds = await fetchGuildIds('at', fetcher);
		expect([...guilds].sort()).toEqual(['1', '2']);
		const call = calls[0];
		expect(call?.url.startsWith('https://discord.com/api/v10/users/@me/guilds')).toBe(true);
		expect(call?.url).toContain('limit=200');
		// with_counts は付けない（ID しか要らない）
		expect(call?.url).not.toContain('with_counts');
		expect((call?.init?.headers as Record<string, string> | undefined)?.Authorization).toBe('Bearer at');
	});

	it('200件を超えるギルドは after でページングする', async () => {
		const first = Array.from({ length: 200 }, (_, index) => ({ id: String(1000 + index) }));
		const second = [{ id: '9999' }];
		let call = 0;
		const { fetcher, calls } = fakeFetcher(() => {
			call += 1;
			return call === 1 ? json(first) : json(second);
		});
		const guilds = await fetchGuildIds('at', fetcher);
		expect(guilds.size).toBe(201);
		expect(guilds.has('9999')).toBe(true);
		expect(calls[1]?.url).toContain('after=1199');
	});

	it('配列以外が返ったらエラーにする（未参加と同一視しない）', async () => {
		const { fetcher } = fakeFetcher(() => json({ message: '401: Unauthorized', code: 0 }, 200));
		await expect(fetchGuildIds('at', fetcher)).rejects.toThrow(/non-array/);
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

	it('ギルドのオーナーは管理権限を持つ', async () => {
		const { fetcher } = fakeFetcher(() => json({ owner_id: 'u1' }));
		expect(await isGuildManager({ botToken: 'bot', guildId: 'g', userId: 'u1', fetcher })).toBe(true);
	});

	it('ADMINISTRATOR を持つロールがあれば管理権限を持つ', async () => {
		const { fetcher } = fakeFetcher((call) => {
			if (call.url.endsWith('/guilds/g')) return json({ owner_id: 'owner' });
			if (call.url.endsWith('/guilds/g/members/u1')) return json({ roles: ['r1', 'r2'] });
			return json([
				{ id: 'r1', permissions: '1024' },
				{ id: 'r2', permissions: String(1n << 3n) },
			]);
		});
		expect(await isGuildManager({ botToken: 'bot', guildId: 'g', userId: 'u1', fetcher })).toBe(true);
	});

	it('MANAGE_GUILD（サーバー管理）を持つロールだけでも管理権限を持つ', async () => {
		const { fetcher } = fakeFetcher((call) => {
			if (call.url.endsWith('/guilds/g')) return json({ owner_id: 'owner' });
			if (call.url.endsWith('/guilds/g/members/u1')) return json({ roles: ['r1'] });
			return json([{ id: 'r1', permissions: String(1n << 5n) }]);
		});
		expect(await isGuildManager({ botToken: 'bot', guildId: 'g', userId: 'u1', fetcher })).toBe(true);
	});

	it('管理権限のビットが無ければ false', async () => {
		const { fetcher } = fakeFetcher((call) => {
			if (call.url.endsWith('/guilds/g')) return json({ owner_id: 'owner' });
			if (call.url.endsWith('/guilds/g/members/u1')) return json({ roles: ['r1', 'r2'] });
			// 1024 = VIEW_CHANNEL。MANAGE_GUILD の1つ下のビット（MANAGE_ROLES = 1<<28）でも通さない。
			return json([
				{ id: 'r1', permissions: '1024' },
				{ id: 'r2', permissions: String(1n << 28n) },
			]);
		});
		expect(await isGuildManager({ botToken: 'bot', guildId: 'g', userId: 'u1', fetcher })).toBe(false);
	});

	it('持っていないロールの権限は数えない', async () => {
		const { fetcher } = fakeFetcher((call) => {
			if (call.url.endsWith('/guilds/g')) return json({ owner_id: 'owner' });
			if (call.url.endsWith('/guilds/g/members/u1')) return json({ roles: ['r1'] });
			return json([
				{ id: 'r1', permissions: '1024' },
				{ id: 'r2', permissions: String(1n << 3n) },
			]);
		});
		expect(await isGuildManager({ botToken: 'bot', guildId: 'g', userId: 'u1', fetcher })).toBe(false);
	});

	it('ギルドに居ない人は管理権限を持たない', async () => {
		const { fetcher } = fakeFetcher((call) => {
			if (call.url.endsWith('/guilds/g')) return json({ owner_id: 'owner' });
			return json({ message: 'Unknown Member' }, 404);
		});
		expect(await isGuildManager({ botToken: 'bot', guildId: 'g', userId: 'u1', fetcher })).toBe(false);
	});
});
