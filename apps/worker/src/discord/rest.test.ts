import { describe, expect, it, vi } from 'vitest';
import { DiscordRest } from './rest';

function strictFetch(this: unknown, _input: RequestInfo | URL, _init?: RequestInit): Promise<Response> {
	if (this !== globalThis) throw new TypeError('Illegal invocation: function called with incorrect `this` reference.');
	return Promise.resolve(new Response(JSON.stringify({ ok: true }), { status: 200, headers: { 'Content-Type': 'application/json' } }));
}

describe('DiscordRest', () => {
	it('fetcher を this 付きで呼ばない（Illegal invocation の回帰テスト）', async () => {
		const rest = new DiscordRest({ token: 't', guildId: '1', fetcher: strictFetch as unknown as typeof fetch });
		await expect(rest.getMember('2')).resolves.toEqual({ ok: true });
	});

	it('429 は retry_after を待って再試行する', async () => {
		const responses = [
			() => new Response(JSON.stringify({ retry_after: 0.01 }), { status: 429 }),
			() => new Response(JSON.stringify({ members: [] }), { status: 200 }),
		];
		let call = 0;
		const fetcher = (() => responses[Math.min(call++, responses.length - 1)]!()) as unknown as typeof fetch;
		const sleep = vi.fn(async () => {});

		const rest = new DiscordRest({ token: 't', guildId: '1', fetcher, sleep });
		await expect(rest.getMember('2')).resolves.toEqual({ members: [] });
		expect(sleep).toHaveBeenCalledWith(10);
		expect(call).toBe(2);
	});

	it('429 の retry_after が読めないときは既定値で続けない', async () => {
		const fetcher = (() => Promise.resolve(new Response('not json', { status: 429 }))) as unknown as typeof fetch;
		const sleep = vi.fn(async () => {});
		const rest = new DiscordRest({ token: 't', guildId: '1', fetcher, sleep });
		await expect(rest.getMember('2')).rejects.toThrow(/retry_after/);
		expect(sleep).not.toHaveBeenCalled();
	});

	it('apiBase を差し替えられる（ローカルの偽 Discord 用）', async () => {
		let requested = '';
		const fetcher = (async (input: RequestInfo | URL) => {
			requested = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
			return new Response('{"roles":[]}', { status: 200, headers: { 'Content-Type': 'application/json' } });
		}) as typeof fetch;
		const rest = new DiscordRest({ token: 't', guildId: '1', apiBase: 'http://127.0.0.1:8788', fetcher });
		await rest.getMember('2');
		expect(requested).toBe('http://127.0.0.1:8788/guilds/1/members/2');
	});

	it('bot 自身のメンバーは /users/@me で ID を引いてから /guilds/{id}/members/{id} で取る', async () => {
		const requested: string[] = [];
		const fetcher = (async (input: RequestInfo | URL) => {
			const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
			requested.push(url);
			const body = url.endsWith('/users/@me') ? { id: 'bot-id' } : { roles: [] };
			return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
		}) as typeof fetch;
		const rest = new DiscordRest({ token: 't', guildId: '1', apiBase: 'http://127.0.0.1:8788', fetcher });
		await rest.getCurrentUserGuildMember();
		expect(requested).toEqual(['http://127.0.0.1:8788/users/@me', 'http://127.0.0.1:8788/guilds/1/members/bot-id']);
	});

	it('チャンネルのメッセージ一覧は取得条件をクエリに載せる', async () => {
		let requested = '';
		const fetcher = (async (input: RequestInfo | URL) => {
			requested = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
			return new Response('[]', { status: 200, headers: { 'Content-Type': 'application/json' } });
		}) as typeof fetch;
		const rest = new DiscordRest({ token: 't', guildId: '1', apiBase: 'http://127.0.0.1:8788', fetcher });
		await rest.getChannelMessages('2', { limit: 10, before: '3' });
		expect(requested).toBe('http://127.0.0.1:8788/channels/2/messages?limit=10&before=3');
	});

	it('メッセージ1件はチャンネルとメッセージ ID で取得する', async () => {
		let requested = '';
		const fetcher = (async (input: RequestInfo | URL) => {
			requested = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
			return new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } });
		}) as typeof fetch;
		const rest = new DiscordRest({ token: 't', guildId: '1', apiBase: 'http://127.0.0.1:8788', fetcher });
		await rest.getChannelMessage('2', '3');
		expect(requested).toBe('http://127.0.0.1:8788/channels/2/messages/3');
	});

	it('リアクションユーザー一覧は絵文字を URL エンコードし、条件をクエリに載せる', async () => {
		let requested = '';
		const fetcher = (async (input: RequestInfo | URL) => {
			requested = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
			return new Response('[]', { status: 200, headers: { 'Content-Type': 'application/json' } });
		}) as typeof fetch;
		const rest = new DiscordRest({ token: 't', guildId: '1', apiBase: 'http://127.0.0.1:8788', fetcher });
		await rest.getChannelMessageReactionUsers('2', '3', 'party:4', { after: '5', limit: 10, type: 1 });
		expect(requested).toBe('http://127.0.0.1:8788/channels/2/messages/3/reactions/party%3A4?type=1&after=5&limit=10');
	});

	it('エラー応答は DiscordApiError にする', async () => {
		const fetcher = (() => Promise.resolve(new Response('missing access', { status: 403 }))) as unknown as typeof fetch;
		const rest = new DiscordRest({ token: 't', guildId: '1', fetcher });
		await expect(rest.getMember('2')).rejects.toThrow(/403/);
	});
});
