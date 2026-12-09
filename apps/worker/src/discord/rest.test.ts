import { describe, expect, it, vi } from 'vitest';
import { DiscordRest } from './rest';

/**
 * workerd は `fetch` を `this` が globalThis でない状態で呼ぶと
 * "Illegal invocation" で落ちる。プロパティ経由で呼んでも壊れないことを固定する。
 */
function strictFetch(this: unknown, _input: RequestInfo | URL, _init?: RequestInit): Promise<Response> {
	if (this !== globalThis) throw new TypeError('Illegal invocation: function called with incorrect `this` reference.');
	return Promise.resolve(new Response(JSON.stringify({ ok: true }), { status: 200, headers: { 'Content-Type': 'application/json' } }));
}

describe('DiscordRest', () => {
	it('fetcher を this 付きで呼ばない（Illegal invocation の回帰テスト）', async () => {
		const rest = new DiscordRest({ token: 't', fetcher: strictFetch as unknown as typeof fetch });
		await expect(rest.getMember('1', '2')).resolves.toEqual({ ok: true });
	});

	it('429 は retry_after を待って再試行する', async () => {
		const responses = [
			() => new Response(JSON.stringify({ retry_after: 0.01 }), { status: 429 }),
			() => new Response(JSON.stringify({ members: [] }), { status: 200 }),
		];
		let call = 0;
		const fetcher = (() => responses[Math.min(call++, responses.length - 1)]!()) as unknown as typeof fetch;
		const sleep = vi.fn(async () => {});

		const rest = new DiscordRest({ token: 't', fetcher, sleep });
		await expect(rest.getMember('1', '2')).resolves.toEqual({ members: [] });
		expect(sleep).toHaveBeenCalledWith(10);
		expect(call).toBe(2);
	});

	it('429 の retry_after が読めないときは既定値で続けない', async () => {
		const fetcher = (() => Promise.resolve(new Response('not json', { status: 429 }))) as unknown as typeof fetch;
		const sleep = vi.fn(async () => {});
		const rest = new DiscordRest({ token: 't', fetcher, sleep });
		await expect(rest.getMember('1', '2')).rejects.toThrow(/retry_after/);
		expect(sleep).not.toHaveBeenCalled();
	});

	it('エラー応答は DiscordApiError にする', async () => {
		const fetcher = (() => Promise.resolve(new Response('missing access', { status: 403 }))) as unknown as typeof fetch;
		const rest = new DiscordRest({ token: 't', fetcher });
		await expect(rest.getMember('1', '2')).rejects.toThrow(/403/);
	});
});
