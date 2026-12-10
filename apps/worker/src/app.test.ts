import { afterEach, describe, expect, it, vi } from 'vitest';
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

	it('/apply は入部フォームの HTML を返す', async () => {
		const env = {
			ASSETS: { fetch: async (request: Request) => new Response(`assets:${new URL(request.url).pathname}`) },
		} as unknown as Env;
		const response = await app.request('https://example.com/apply', undefined, env, executionCtx);
		expect(response.status).toBe(200);
		await expect(response.text()).resolves.toBe('assets:/apply.html');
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
		const token = await signSession('test-secret', { userId: 'u1', name: 'okazu', canManage: true, exp: Date.now() + 60_000 });
		const env = {
			SESSION_SECRET: 'test-secret',
			GUILD_AGENT: {
				idFromName: (name: string) => name,
				get: () => ({ listMembers: async () => [], listPending: async () => [] }),
			},
		} as unknown as Env;

		const response = await app.request('/api/members', { headers: { cookie: `dm_session=${token}` } }, env, executionCtx);
		expect(response.status).toBe(200);
		await expect(response.json()).resolves.toEqual({ members: [] });
	});

	it('管理権限を持たないセッションでは /api は 403', async () => {
		const { signSession } = await import('./auth/session');
		const env = {
			SESSION_SECRET: 'test-secret',
			GUILD_AGENT: { idFromName: (name: string) => name, get: () => ({}) },
		} as unknown as Env;

		// 入部フォーム用に発行したセッション（ギルド参加はしているが管理権限は無い）。
		const member = await signSession('test-secret', {
			userId: 'u1',
			name: 'okazu',
			inGuild: true,
			canManage: false,
			exp: Date.now() + 60_000,
		});
		const forbidden = await app.request('/api/members', { headers: { cookie: `dm_session=${member}` } }, env, executionCtx);
		expect(forbidden.status).toBe(403);
		await expect(forbidden.json()).resolves.toMatchObject({ login: '/auth/login' });

		// 古いセッション（canManage が載っていない）も通さない。
		const legacy = await signSession('test-secret', { userId: 'u1', name: 'okazu', exp: Date.now() + 60_000 });
		const legacyResponse = await app.request('/api/members', { headers: { cookie: `dm_session=${legacy}` } }, env, executionCtx);
		expect(legacyResponse.status).toBe(403);

		// 入部フォームだけは管理権限が無くても開ける。
		const apply = await app.request('/api/apply', { headers: { cookie: `dm_session=${member}` } }, env, executionCtx);
		expect(apply.status).not.toBe(403);
	});

	it('/auth/me はセッションの管理権限を返す', async () => {
		const { signSession } = await import('./auth/session');
		const env = { SESSION_SECRET: 'test-secret' } as unknown as Env;
		const token = await signSession('test-secret', {
			userId: 'u1',
			name: 'okazu',
			inGuild: true,
			canManage: true,
			exp: Date.now() + 60_000,
		});

		const response = await app.request('/auth/me', { headers: { cookie: `dm_session=${token}` } }, env, executionCtx);
		expect(response.status).toBe(200);
		await expect(response.json()).resolves.toMatchObject({
			authenticated: true,
			user: { id: 'u1', name: 'okazu', inGuild: true, canManage: true },
		});
	});

	it('承認 API はセッションが無ければ 401', async () => {
		const response = await app.request('/api/pending/pa_1/approve', { method: 'POST' }, {} as Env, executionCtx);
		expect(response.status).toBe(401);
	});

	it('承認 API はセッションがあれば dispatch を通る（対象が無ければ通知）', async () => {
		const { signSession } = await import('./auth/session');
		const token = await signSession('test-secret', { userId: 'admin', name: 'admin', canManage: true, exp: Date.now() + 60_000 });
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
		expect(location).toContain('scope=identify+guilds');
		expect(location).toContain('redirect_uri=https%3A%2F%2Fexample.com%2Fauth%2Fcallback');
		expect(response.headers.get('set-cookie')).toContain('dm_oauth_state=');
	});

	describe('/auth/callback', () => {
		const env = {
			DISCORD_APPLICATION_ID: 'app',
			DISCORD_CLIENT_SECRET: 'sec',
			SESSION_SECRET: 'sess',
			DISCORD_BOT_TOKEN: 'bot',
			DISCORD_GUILD_ID: '1',
		} as unknown as Env;
		/** state Cookie は nonce と戻り先の JSON。callback の state は Cookie の nonce と一致する必要がある。 */
		const nonceA = 'a'.repeat(32);
		const nonceB = 'b'.repeat(32);
		const stateCookie = (nonce: string, next = '/') =>
			`dm_oauth_state=${btoa(JSON.stringify({ nonce, next })).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '')}`;
		const callback = (nonce: string, cookie: string) =>
			app.request(`https://example.com/auth/callback?code=code&state=${nonce}`, { headers: { cookie } }, env, executionCtx);

		afterEach(() => {
			vi.unstubAllGlobals();
		});

		it('state が食い違えば login=state に戻す', async () => {
			const response = await callback(nonceA, stateCookie(nonceB));
			await expect(response.text()).resolves.toBe('');
			expect(response.headers.get('location')).toBe('/?login=state');
		});

		it('state Cookie が無ければ通さない（使い捨て）', async () => {
			const response = await callback(nonceA, '');
			expect(response.headers.get('location')).toBe('/?login=state');
		});

		it('secret 不一致（401 invalid_client）は reason=client で返す', async () => {
			vi.stubGlobal(
				'fetch',
				vi.fn(async () => new Response(JSON.stringify({ error: 'invalid_client' }), { status: 401 })),
			);
			const response = await callback(nonceA, stateCookie(nonceA));
			expect(response.headers.get('location')).toBe('/?login=error&reason=client');
			expect(vi.mocked(fetch)).toHaveBeenCalledTimes(1);
		});

		it('code 失効（400 invalid_grant）は reason=code で返す', async () => {
			vi.stubGlobal(
				'fetch',
				vi.fn(async () => new Response(JSON.stringify({ error: 'invalid_grant' }), { status: 400 })),
			);
			const response = await callback(nonceA, stateCookie(nonceA));
			expect(response.headers.get('location')).toBe('/?login=error&reason=code');
		});

		it('管理者なら session cookie を発行して / に戻す', async () => {
			vi.stubGlobal(
				'fetch',
				vi.fn(async (input: RequestInfo | URL) => {
					const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
					if (url.endsWith('/oauth2/token')) return new Response(JSON.stringify({ access_token: 'at' }), { status: 200 });
					if (url.endsWith('/users/@me'))
						return new Response(JSON.stringify({ id: 'u1', username: 'okazu', global_name: 'OKAZU' }), { status: 200 });
					if (url.endsWith('/users/@me/guilds')) return new Response(JSON.stringify([{ id: '1' }]), { status: 200 });
					if (url.endsWith('/guilds/1')) return new Response(JSON.stringify({ owner_id: 'u1' }), { status: 200 });
					return new Response('nope', { status: 500 });
				}),
			);
			const response = await callback(nonceA, stateCookie(nonceA));
			expect(response.headers.get('location')).toBe('/');
			expect(response.headers.get('set-cookie')).toContain('dm_session=');
			// state Cookie は消す（使い捨て）
			expect(response.headers.get('set-cookie')).toContain('dm_oauth_state=;');
		});
		it('サーバー管理（MANAGE_GUILD）だけでも dashboard のセッションを発行する', async () => {
			vi.stubGlobal(
				'fetch',
				vi.fn(async (input: RequestInfo | URL) => {
					const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
					if (url.endsWith('/oauth2/token'))
						return new Response(JSON.stringify({ access_token: 'at', scope: 'identify guilds' }), { status: 200 });
					if (url.endsWith('/users/@me'))
						return new Response(JSON.stringify({ id: 'u1', username: 'okazu', global_name: 'OKAZU' }), { status: 200 });
					if (url.includes('/users/@me/guilds')) return new Response(JSON.stringify([{ id: '1' }]), { status: 200 });
					if (url.endsWith('/guilds/1')) return new Response(JSON.stringify({ owner_id: 'owner' }), { status: 200 });
					if (url.endsWith('/guilds/1/members/u1')) return new Response(JSON.stringify({ roles: ['r1'] }), { status: 200 });
					// MANAGE_GUILD（1 << 5）だけを持つロール
					if (url.endsWith('/guilds/1/roles'))
						return new Response(JSON.stringify([{ id: 'r1', permissions: String(1n << 5n) }]), { status: 200 });
					return new Response('nope', { status: 500 });
				}),
			);
			const response = await callback(nonceA, stateCookie(nonceA));
			expect(response.headers.get('location')).toBe('/');
			expect((await sessionFrom(response))?.canManage).toBe(true);
		});

		it('管理権限が無ければ dashboard に入れず login=forbidden に戻す', async () => {
			vi.stubGlobal(
				'fetch',
				vi.fn(async (input: RequestInfo | URL) => {
					const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
					if (url.endsWith('/oauth2/token'))
						return new Response(JSON.stringify({ access_token: 'at', scope: 'identify guilds' }), { status: 200 });
					if (url.endsWith('/users/@me'))
						return new Response(JSON.stringify({ id: 'u1', username: 'okazu', global_name: 'OKAZU' }), { status: 200 });
					if (url.includes('/users/@me/guilds')) return new Response(JSON.stringify([{ id: '1' }]), { status: 200 });
					if (url.endsWith('/guilds/1')) return new Response(JSON.stringify({ owner_id: 'owner' }), { status: 200 });
					if (url.endsWith('/guilds/1/members/u1')) return new Response(JSON.stringify({ roles: ['r1'] }), { status: 200 });
					if (url.endsWith('/guilds/1/roles')) return new Response(JSON.stringify([{ id: 'r1', permissions: '1024' }]), { status: 200 });
					return new Response('nope', { status: 500 });
				}),
			);
			const response = await callback(nonceA, stateCookie(nonceA));
			expect(response.headers.get('location')).toBe('/?login=forbidden');
			// session cookie は発行しない（承認待ちを覗ける入部フォーム用のセッションを渡さない）
			expect(response.headers.get('set-cookie') ?? '').not.toContain('dm_session=');
		});

		/** `set-cookie` からセッションを読む（inGuild の判定を確かめる）。 */
		async function sessionFrom(response: Response) {
			const { verifySession } = await import('./auth/session');
			const cookie = response.headers.get('set-cookie') ?? '';
			const match = /dm_session=([^;]+)/.exec(cookie);
			return match?.[1] ? verifySession('sess', match[1]) : null;
		}

		it('guilds スコープで参加を確認し、入部フォームへ戻す', async () => {
			vi.stubGlobal(
				'fetch',
				vi.fn(async (input: RequestInfo | URL) => {
					const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
					if (url.endsWith('/oauth2/token'))
						return new Response(JSON.stringify({ access_token: 'at', scope: 'identify guilds' }), { status: 200 });
					if (url.endsWith('/users/@me'))
						return new Response(JSON.stringify({ id: 'u1', username: 'okazu', global_name: 'OKAZU' }), { status: 200 });
					if (url.includes('/users/@me/guilds')) return new Response(JSON.stringify([{ id: '1' }]), { status: 200 });
					if (url.endsWith('/guilds/1')) return new Response(JSON.stringify({ owner_id: 'someone' }), { status: 200 });
					if (url.endsWith('/guilds/1/members/u1')) return new Response(JSON.stringify({ roles: [] }), { status: 200 });
					if (url.endsWith('/guilds/1/roles')) return new Response(JSON.stringify([]), { status: 200 });
					return new Response('nope', { status: 500 });
				}),
			);
			const response = await app.request(
				`https://example.com/auth/callback?code=code&state=${nonceA}`,
				{ headers: { cookie: stateCookie(nonceA, '/apply') } },
				env,
				executionCtx,
			);
			expect(response.headers.get('location')).toBe('/apply');
			expect((await sessionFrom(response))?.inGuild).toBe(true);
		});

		it('guilds の一覧に無くても bot が「居る」と言えば参加扱い', async () => {
			vi.stubGlobal(
				'fetch',
				vi.fn(async (input: RequestInfo | URL) => {
					const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
					if (url.endsWith('/oauth2/token'))
						return new Response(JSON.stringify({ access_token: 'at', scope: 'identify guilds' }), { status: 200 });
					if (url.endsWith('/users/@me'))
						return new Response(JSON.stringify({ id: 'u1', username: 'okazu', global_name: null }), { status: 200 });
					// 一覧には出てこない（ページング取りこぼし・キャッシュ等）
					if (url.includes('/users/@me/guilds')) return new Response(JSON.stringify([]), { status: 200 });
					if (url.endsWith('/guilds/1/members/u1')) return new Response(JSON.stringify({ roles: [] }), { status: 200 });
					if (url.endsWith('/guilds/1')) return new Response(JSON.stringify({ owner_id: 'someone' }), { status: 200 });
					if (url.endsWith('/guilds/1/roles')) return new Response(JSON.stringify([]), { status: 200 });
					return new Response('nope', { status: 500 });
				}),
			);
			const response = await app.request(
				`https://example.com/auth/callback?code=code&state=${nonceA}`,
				{ headers: { cookie: stateCookie(nonceA, '/apply') } },
				env,
				executionCtx,
			);
			expect(response.headers.get('location')).toBe('/apply');
			expect((await sessionFrom(response))?.inGuild).toBe(true);
		});

		it('guilds スコープが付いていなければ未参加にせず、連携し直しへ回す', async () => {
			vi.stubGlobal(
				'fetch',
				vi.fn(async (input: RequestInfo | URL) => {
					const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
					// scope に guilds が無い（古い認可）
					if (url.endsWith('/oauth2/token'))
						return new Response(JSON.stringify({ access_token: 'at', scope: 'identify' }), { status: 200 });
					if (url.endsWith('/users/@me'))
						return new Response(JSON.stringify({ id: 'u1', username: 'okazu', global_name: 'OKAZU' }), { status: 200 });
					if (url.endsWith('/guilds/1')) return new Response(JSON.stringify({ owner_id: 'u1' }), { status: 200 });
					return new Response('nope', { status: 500 });
				}),
			);
			const response = await app.request(
				`https://example.com/auth/callback?code=code&state=${nonceA}`,
				{ headers: { cookie: stateCookie(nonceA, '/apply') } },
				env,
				executionCtx,
			);
			expect(response.headers.get('location')).toBe('/apply?join=unknown');
			expect((await sessionFrom(response))?.inGuild).toBeNull();
		});

		it('ユーザー取得で落ちたら reason=user で返す', async () => {
			vi.stubGlobal(
				'fetch',
				vi.fn(async (input: RequestInfo | URL) => {
					const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
					return url.includes('/oauth2/token')
						? new Response(JSON.stringify({ access_token: 'token' }), { status: 200 })
						: new Response('nope', { status: 500 });
				}),
			);
			const response = await callback(nonceA, stateCookie(nonceA));
			expect(response.headers.get('location')).toBe('/?login=error&reason=user');
		});
	});
});

describe('設定・ロール同期 API', () => {
	afterEach(() => {
		vi.unstubAllGlobals();
	});

	const roleId = '123456789012345678';
	const settings = { fiscalStartMonth: 4, maxGrade: 10, gradeRoleIds: { 2: roleId } };
	const queue = { queued: 3, done: 1, failed: 0 };
	const jobs = [
		{
			id: 'rj1',
			discordId: '111111111111111111',
			displayName: 'Aki',
			roleId,
			op: 'add',
			state: 'queued',
			attempts: 0,
			notBefore: 1_000,
			lastError: null,
			updatedAt: 2_000,
		},
	];

	function tokenEnv(
		members: { discordId: string }[] = [],
		roleJobs: (input?: { states?: string[]; limit?: number }) => Promise<typeof jobs> = async (input = {}) => {
			const filtered = input.states && input.states.length > 0 ? jobs.filter((job) => input.states?.includes(job.state)) : jobs;
			return filtered.slice(0, input.limit ?? 20);
		},
	) {
		const setGradeRole = vi.fn(async () => settings);
		const clearGradeRole = vi.fn(async () => settings);
		const syncMemberRoles = vi.fn(async () => ({ queued: 1 }));
		const roleQueueStatus = vi.fn(async () => queue);
		const listRoleJobs = vi.fn(roleJobs);
		const listMembers = vi.fn(async () => members);
		const recordAudit = vi.fn(async () => {});
		const env = {
			DASHBOARD_TOKEN: 'secret',
			DISCORD_BOT_TOKEN: 'bot',
			DISCORD_GUILD_ID: 'g',
			GUILD_AGENT: {
				idFromName: (name: string) => name,
				get: () => ({ setGradeRole, clearGradeRole, syncMemberRoles, roleQueueStatus, listRoleJobs, listMembers, recordAudit }),
			},
		} as unknown as Env;
		return { env, setGradeRole, clearGradeRole, syncMemberRoles, roleQueueStatus, listRoleJobs, listMembers, recordAudit };
	}

	function tokenRequest(path: string, init: RequestInit = {}) {
		const headers = new Headers(init.headers);
		headers.set('authorization', 'Bearer secret');
		return app.request(path, { ...init, headers }, tokenEnv().env, executionCtx);
	}

	it('未認証は新しい書き込みエンドポイントでも 401', async () => {
		const requests = [
			{ path: '/api/settings/grade-roles/2', method: 'PUT', body: JSON.stringify({ roleId }) },
			{ path: '/api/settings/grade-roles/2', method: 'DELETE' },
			{ path: `/api/members/${roleId}/sync-roles`, method: 'POST' },
			{ path: '/api/sync-roles', method: 'POST' },
		];
		for (const request of requests) {
			const response = await app.request(
				request.path,
				{
					method: request.method,
					body: request.body,
					headers: request.body ? { 'content-type': 'application/json' } : undefined,
				},
				{} as Env,
				executionCtx,
			);
			expect(response.status).toBe(401);
		}
	});

	it('学年とロール ID が不正なら 400', async () => {
		const invalidGrades = ['0', '11', '2.5', 'abc', '1e1', '0x1'];
		for (const grade of invalidGrades) {
			const response = await tokenRequest(`/api/settings/grade-roles/${grade}`, {
				method: 'PUT',
				body: JSON.stringify({ roleId }),
				headers: { 'content-type': 'application/json' },
			});
			expect(response.status).toBe(400);
		}

		const invalidRoleIds = ['', '123', '123456789012345678901', '12345678901234567x'];
		for (const invalidRoleId of invalidRoleIds) {
			const response = await tokenRequest('/api/settings/grade-roles/2', {
				method: 'PUT',
				body: JSON.stringify({ roleId: invalidRoleId }),
				headers: { 'content-type': 'application/json' },
			});
			expect(response.status).toBe(400);
		}

		const missingBody = await tokenRequest('/api/settings/grade-roles/2', {
			method: 'PUT',
			headers: { 'content-type': 'application/json' },
		});
		expect(missingBody.status).toBe(400);

		const invalidDelete = await tokenRequest('/api/settings/grade-roles/11', { method: 'DELETE' });
		expect(invalidDelete.status).toBe(400);
	});

	it('PUT /api/settings/grade-roles/:grade は設定を更新して監査ログを残す', async () => {
		const { env, setGradeRole, recordAudit } = tokenEnv();
		const response = await app.request(
			'/api/settings/grade-roles/2',
			{
				method: 'PUT',
				headers: { authorization: 'Bearer secret', 'content-type': 'application/json' },
				body: JSON.stringify({ roleId }),
			},
			env,
			executionCtx,
		);
		expect(response.status).toBe(200);
		await expect(response.json()).resolves.toEqual({ settings });
		expect(setGradeRole).toHaveBeenCalledWith(2, roleId);
		expect(recordAudit).toHaveBeenCalledWith({
			actorId: 'token',
			action: 'member.roles.set',
			target: '2',
			detail: { roleId },
		});
	});

	it('DELETE /api/settings/grade-roles/:grade は対応を消す', async () => {
		const { env, clearGradeRole, recordAudit } = tokenEnv();
		const response = await app.request(
			'/api/settings/grade-roles/2',
			{ method: 'DELETE', headers: { authorization: 'Bearer secret' } },
			env,
			executionCtx,
		);
		expect(response.status).toBe(200);
		await expect(response.json()).resolves.toEqual({ settings });
		expect(clearGradeRole).toHaveBeenCalledWith(2);
		expect(recordAudit).toHaveBeenCalledWith({ actorId: 'token', action: 'member.roles.clear', target: '2' });
	});

	it('GET /api/role-queue は件数と jobs を返す', async () => {
		const { env, roleQueueStatus, listRoleJobs } = tokenEnv();
		const response = await app.request('/api/role-queue', { headers: { authorization: 'Bearer secret' } }, env, executionCtx);
		expect(response.status).toBe(200);
		await expect(response.json()).resolves.toEqual({ queue, jobs });
		expect(roleQueueStatus).toHaveBeenCalledTimes(1);
		expect(listRoleJobs).toHaveBeenCalledWith({ states: ['failed'], limit: 10 });
		expect(listRoleJobs).toHaveBeenCalledWith({ limit: 20 });
	});

	it('GET /api/role-queue は失敗を最大10件先頭に、全体で最大20件を重複なく返す', async () => {
		const baseJob = jobs[0]!;
		const failedJobs = Array.from({ length: 12 }, (_, index) => ({
			...baseJob,
			id: `failed-${index}`,
			state: 'failed',
			updatedAt: 1_000 + index,
		}));
		const recentJobs = [
			{ ...baseJob, id: 'failed-0', state: 'failed' },
			{ ...baseJob, id: 'failed-1', state: 'failed' },
			...Array.from({ length: 20 }, (_, index) => ({ ...baseJob, id: `recent-${index}`, state: 'done' })),
		];
		const { env } = tokenEnv([], async (input = {}) =>
			input.states?.includes('failed') ? failedJobs.slice(0, input.limit ?? 20) : recentJobs.slice(0, input.limit ?? 20),
		);

		const response = await app.request('/api/role-queue', { headers: { authorization: 'Bearer secret' } }, env, executionCtx);
		expect(response.status).toBe(200);
		const body = (await response.json()) as { jobs: { id: string }[] };
		expect(body.jobs.map((job) => job.id)).toEqual([
			...failedJobs.slice(0, 10).map((job) => job.id),
			...recentJobs.slice(2, 12).map((job) => job.id),
		]);
	});

	it('POST /api/members/:discordId/sync-roles は1人分を積んで状態を返す', async () => {
		const { env, syncMemberRoles, roleQueueStatus } = tokenEnv();
		const response = await app.request(
			`/api/members/${roleId}/sync-roles`,
			{ method: 'POST', headers: { authorization: 'Bearer secret' } },
			env,
			executionCtx,
		);
		expect(response.status).toBe(200);
		await expect(response.json()).resolves.toEqual({ queued: 1, status: queue });
		expect(syncMemberRoles).toHaveBeenCalledWith(roleId);
		expect(roleQueueStatus).toHaveBeenCalledTimes(1);
	});

	it('GET /api/roles は @everyone と連携アプリのロールを除いて返す', async () => {
		const { env } = tokenEnv();
		const fetchMock = vi.fn(
			async (_input: RequestInfo | URL) =>
				new Response(
					JSON.stringify([
						{ id: 'g', name: '@everyone', position: 0, managed: false, colors: { primary_color: 0 } },
						{ id: 'r1', name: '学部1年', position: 1, managed: false, colors: { primary_color: 0 } },
						{ id: 'r2', name: 'BOT', position: 9, managed: true, colors: { primary_color: 0 } },
						{ id: 'r3', name: '運営', position: 5, managed: false, colors: { primary_color: 5_797_746 } },
					]),
					{ status: 200, headers: { 'content-type': 'application/json' } },
				),
		);
		vi.stubGlobal('fetch', fetchMock);

		const response = await app.request('/api/roles', { headers: { authorization: 'Bearer secret' } }, env, executionCtx);
		expect(response.status).toBe(200);
		await expect(response.json()).resolves.toEqual({
			roles: [
				{ id: 'r3', name: '運営', color: 5_797_746, position: 5 },
				{ id: 'r1', name: '学部1年', color: 0, position: 1 },
			],
		});
		expect(fetchMock.mock.calls[0]?.[0]).toBe('https://discord.com/api/v10/guilds/g/roles');
	});

	it('GET /api/roles は Discord が落ちたら 502 で理由を返す', async () => {
		const { env } = tokenEnv();
		vi.stubGlobal(
			'fetch',
			vi.fn(async () => new Response('boom', { status: 500 })),
		);

		const response = await app.request('/api/roles', { headers: { authorization: 'Bearer secret' } }, env, executionCtx);
		expect(response.status).toBe(502);
		await expect(response.json()).resolves.toEqual({ error: 'failed to fetch guild roles' });
	});

	it('GET /api/roles は未認証なら 401', async () => {
		const response = await app.request('/api/roles', undefined, {} as Env, executionCtx);
		expect(response.status).toBe(401);
	});

	it('POST /api/sync-roles は在籍メンバー全員分を積んで合計を返す', async () => {
		const { env, syncMemberRoles, roleQueueStatus, listMembers } = tokenEnv([
			{ discordId: '111111111111111111' },
			{ discordId: '222222222222222222' },
		]);
		const response = await app.request(
			'/api/sync-roles',
			{ method: 'POST', headers: { authorization: 'Bearer secret' } },
			env,
			executionCtx,
		);
		expect(response.status).toBe(200);
		await expect(response.json()).resolves.toEqual({ queued: 2, status: queue });
		expect(listMembers).toHaveBeenCalledWith({ status: 'active' });
		expect(syncMemberRoles).toHaveBeenCalledTimes(2);
		expect(syncMemberRoles).toHaveBeenNthCalledWith(1, '111111111111111111');
		expect(syncMemberRoles).toHaveBeenNthCalledWith(2, '222222222222222222');
		expect(roleQueueStatus).toHaveBeenCalledTimes(1);
	});
});
