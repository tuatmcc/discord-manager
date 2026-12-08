import { describe, expect, it } from 'vitest';
import { app } from './app';
import { getAction } from './actions/registry';
import { bytesToHex } from './lib/hex';

const encoder = new TextEncoder();
const executionCtx = { waitUntil() {}, passThroughOnException() {} } as unknown as ExecutionContext;

async function signedRequest(rawBody: string, options: { tamper?: boolean } = {}) {
	const pair = (await crypto.subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify'])) as CryptoKeyPair;
	const publicKeyHex = bytesToHex((await crypto.subtle.exportKey('raw', pair.publicKey)) as ArrayBuffer);
	const timestamp = '1765000000';
	const signature = bytesToHex(await crypto.subtle.sign('Ed25519', pair.privateKey, encoder.encode(`${timestamp}${rawBody}`)));

	const request = new Request('http://localhost/discord/interactions', {
		method: 'POST',
		headers: {
			'Content-Type': 'application/json',
			'X-Signature-Ed25519': signature,
			'X-Signature-Timestamp': timestamp,
		},
		body: options.tamper ? rawBody.replace('"type"', '"type" ') : rawBody,
	});
	return { request, env: { DISCORD_PUBLIC_KEY: publicKeyHex, DISCORD_GUILD_ID: '1' } as unknown as Env };
}

describe('app', () => {
	it('署名付きの PING に応答する', async () => {
		const { request, env } = await signedRequest('{ "type": 1,\n  "id": "1", "application_id": "2", "token": "t" }');
		const response = await app.request(request, undefined, env, executionCtx);
		expect(response.status).toBe(200);
		await expect(response.json()).resolves.toEqual({ type: 1 });
	});

	it('署名が合わなければ 401', async () => {
		const { request, env } = await signedRequest('{"type":1,"id":"1","application_id":"2","token":"t"}', { tamper: true });
		const response = await app.request(request, undefined, env, executionCtx);
		expect(response.status).toBe(401);
	});

	it('app を読み込むだけで action が registry に載る（本番バンドルの登録漏れ防止）', () => {
		expect(getAction('member.whoami')).toBeDefined();
		expect(getAction('year.snapshot')).toBeDefined();
	});

	it('/health は開いている', async () => {
		const response = await app.request('/health', undefined, {} as Env, executionCtx);
		expect(response.status).toBe(200);
	});

	it('/api はセッションもトークンも無ければ 401', async () => {
		const unset = await app.request('/api/members', undefined, {} as Env, executionCtx);
		expect(unset.status).toBe(401);
		await expect(unset.json()).resolves.toMatchObject({ login: '/auth/login' });

		const mismatch = await app.request(
			'/api/members',
			{ headers: { authorization: 'Bearer wrong' } },
			{ DASHBOARD_TOKEN: 'secret' } as unknown as Env,
			executionCtx,
		);
		expect(mismatch.status).toBe(401);
	});

	it('セッション Cookie が正しければ /api を通る', async () => {
		const { signSession } = await import('./auth/session');
		const token = await signSession('test-secret', { userId: 'u1', name: 'okazu', exp: Date.now() + 60_000 });
		const env = {
			SESSION_SECRET: 'test-secret',
			GUILD_AGENT: {
				idFromName: (name: string) => name,
				get: () => ({ listMembers: async () => [], countByGrade: async () => [], listPending: async () => [] }),
			},
		} as unknown as Env;

		const response = await app.request('/api/members', { headers: { cookie: `dm_session=${token}` } }, env, executionCtx);
		expect(response.status).toBe(200);
		await expect(response.json()).resolves.toEqual({ members: [] });
	});

	it('承認 API はセッションが無ければ 401', async () => {
		const response = await app.request('/api/pending/pa_1/approve', { method: 'POST' }, {} as Env, executionCtx);
		expect(response.status).toBe(401);
	});

	it('承認 API はセッションがあれば dispatch を通る（対象が無ければ通知）', async () => {
		const { signSession } = await import('./auth/session');
		const token = await signSession('test-secret', { userId: 'admin', name: 'admin', exp: Date.now() + 60_000 });
		const env = {
			SESSION_SECRET: 'test-secret',
			DISCORD_BOT_TOKEN: 'dummy',
			DISCORD_GUILD_ID: 'g',
			GUILD_AGENT: {
				idFromName: (name: string) => name,
				get: () => ({
					getPending: async () => null,
					recordAudit: async () => {},
				}),
			},
		} as unknown as Env;

		const response = await app.request(
			'/api/pending/pa_missing/approve',
			{ method: 'POST', headers: { cookie: `dm_session=${token}` } },
			env,
			executionCtx,
		);
		expect(response.status).toBe(200);
		const body = (await response.json()) as { ok: boolean; message: string };
		expect(body.ok).toBe(true);
		expect(body.message).toContain('見つからない');
	});

	it('/auth/login は設定が無ければ 503 で理由を返す', async () => {
		const response = await app.request('/auth/login', undefined, {} as Env, executionCtx);
		expect(response.status).toBe(503);
		await expect(response.json()).resolves.toMatchObject({ error: 'discord oauth is not configured' });
	});

	it('/auth/login は設定があれば Discord へリダイレクトする', async () => {
		const response = await app.request(
			'https://example.com/auth/login',
			undefined,
			{ DISCORD_APPLICATION_ID: 'app', DISCORD_CLIENT_SECRET: 'sec', SESSION_SECRET: 'sess' } as unknown as Env,
			executionCtx,
		);
		expect(response.status).toBe(302);
		const location = response.headers.get('location') ?? '';
		expect(location.startsWith('https://discord.com/oauth2/authorize?')).toBe(true);
		expect(location).toContain('client_id=app');
		expect(location).toContain('redirect_uri=https%3A%2F%2Fexample.com%2Fauth%2Fcallback');
		expect(response.headers.get('set-cookie')).toContain('dm_oauth_state=');
	});
});
