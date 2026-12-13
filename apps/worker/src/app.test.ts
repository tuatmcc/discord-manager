import { afterEach, describe, expect, it, vi } from 'vitest';
import { app } from './app';
import { getAction } from './actions/registry';
import { ADMINISTRATOR, MANAGE_GUILD } from './discord/permissions';
import { bytesToHex } from './lib/hex';

const GUILD_ID = '967510601578446941';
const OTHER_GUILD_ID = '967510601578446942';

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

	it('/api の例外は JSON の 500 にする', async () => {
		const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
		try {
			const env = {
				DASHBOARD_TOKEN: 'secret',
				DISCORD_GUILD_ID: GUILD_ID,
				GUILD_AGENT: {
					idFromName: (name: string) => name,
					get: () => ({
						listDashboardMembers: async () => {
							throw new Error('boom');
						},
					}),
				},
			} as unknown as Env;

			const response = await app.request(`/api/g/${GUILD_ID}/members`, { headers: { authorization: 'Bearer secret' } }, env, executionCtx);

			expect(response.status).toBe(500);
			expect(response.headers.get('content-type')).toContain('application/json');
			await expect(response.json()).resolves.toEqual({ error: '処理に失敗しました。' });
		} finally {
			errorSpy.mockRestore();
		}
	});

	it('/api 以外の例外は従来どおりテキストの 500 にする', async () => {
		const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
		try {
			const env = {
				ASSETS: {
					fetch: async () => {
						throw new Error('boom');
					},
				},
			} as unknown as Env;

			const response = await app.request('https://example.com/anything', undefined, env, executionCtx);

			expect(response.status).toBe(500);
			expect(response.headers.get('content-type')).toContain('text/plain');
			await expect(response.text()).resolves.toBe('Internal Server Error');
		} finally {
			errorSpy.mockRestore();
		}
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
		const token = await signSession('test-secret', {
			userId: 'u1',
			name: 'okazu',
			managedGuildIds: [GUILD_ID],
			exp: Date.now() + 60_000,
		});
		const env = {
			SESSION_SECRET: 'test-secret',
			DISCORD_GUILD_ID: GUILD_ID,
			GUILD_AGENT: {
				idFromName: (name: string) => name,
				get: () => ({ listDashboardMembers: async () => [], listPending: async () => [] }),
			},
		} as unknown as Env;

		const response = await app.request(`/api/g/${GUILD_ID}/members`, { headers: { cookie: `dm_session=${token}` } }, env, executionCtx);
		expect(response.status).toBe(200);
		await expect(response.json()).resolves.toEqual({ members: [] });
	});

	it('管理できないギルドの /api は 403（登録情報を漏らさない）', async () => {
		const { signSession } = await import('./auth/session');
		const env = {
			SESSION_SECRET: 'test-secret',
			DISCORD_GUILD_ID: GUILD_ID,
			GUILD_AGENT: { idFromName: (name: string) => name, get: () => ({}) },
		} as unknown as Env;

		const member = await signSession('test-secret', {
			userId: 'u1',
			name: 'okazu',
			inGuild: true,
			managedGuildIds: [OTHER_GUILD_ID],
			exp: Date.now() + 60_000,
		});
		const forbidden = await app.request(`/api/g/${GUILD_ID}/members`, { headers: { cookie: `dm_session=${member}` } }, env, executionCtx);
		expect(forbidden.status).toBe(403);
		await expect(forbidden.json()).resolves.toEqual({ error: 'guild not managed' });

		const legacy = await signSession('test-secret', { userId: 'u1', name: 'okazu', exp: Date.now() + 60_000 });
		const legacyResponse = await app.request(
			`/api/g/${GUILD_ID}/members`,
			{ headers: { cookie: `dm_session=${legacy}` } },
			env,
			executionCtx,
		);
		expect(legacyResponse.status).toBe(403);
		await expect(legacyResponse.json()).resolves.toEqual({ error: 'guild not managed' });

		const applyEnv = {
			...env,
			GUILD_AGENT: { idFromName: (name: string) => name, get: () => ({ getMember: async () => null, listApplyPending: async () => [] }) },
		} as unknown as Env;
		const apply = await app.request('/api/apply', { headers: { cookie: `dm_session=${member}` } }, applyEnv, executionCtx);
		expect(apply.status).not.toBe(403);
	});

	it('Bearer トークンはどのギルドの登録情報にも届く', async () => {
		const env = {
			DASHBOARD_TOKEN: 'secret',
			DISCORD_GUILD_ID: GUILD_ID,
			GUILD_AGENT: { idFromName: (name: string) => name, get: () => ({ listDashboardMembers: async () => [] }) },
		} as unknown as Env;
		const response = await app.request(
			'/api/g/999999999999999999/members',
			{ headers: { authorization: 'Bearer secret' } },
			env,
			executionCtx,
		);
		expect(response.status).toBe(200);
		await expect(response.json()).resolves.toEqual({ members: [] });
	});

	it('Bearer トークンでも不正なギルド ID は DO を触る前に 400', async () => {
		const get = vi.fn();
		const env = {
			DASHBOARD_TOKEN: 'secret',
			DISCORD_GUILD_ID: GUILD_ID,
			GUILD_AGENT: { idFromName: (name: string) => name, get },
		} as unknown as Env;

		for (const path of ['/api/g/abc/members', '/api/g/1/settings', '/api/g/not-a-guild/settings']) {
			const response = await app.request(path, { headers: { authorization: 'Bearer secret' } }, env, executionCtx);
			expect(response.status, path).toBe(400);
			await expect(response.json()).resolves.toEqual({ error: 'invalid guild id' });
		}
		expect(get).not.toHaveBeenCalled();
	});

	it('/api/guilds は bot のギルド一覧をセッションの管理ギルドに絞る', async () => {
		const { signSession } = await import('./auth/session');
		const token = await signSession('test-secret', {
			userId: 'u1',
			name: 'okazu',
			managedGuildIds: ['2', '3'],
			exp: Date.now() + 60_000,
		});
		vi.stubGlobal(
			'fetch',
			vi.fn(
				async () =>
					new Response(
						JSON.stringify([
							{ id: '1', name: 'Zeta', icon: null, owner: false, permissions: '0' },
							{ id: '2', name: 'Beta', icon: 'hash', owner: false, permissions: '8' },
							{ id: '3', name: 'Alpha', icon: null, owner: true, permissions: '0' },
						]),
						{ status: 200, headers: { 'content-type': 'application/json' } },
					),
			),
		);
		const env = {
			SESSION_SECRET: 'test-secret',
			DISCORD_BOT_TOKEN: 'bot',
			DISCORD_GUILD_ID: GUILD_ID,
			GUILD_AGENT: { idFromName: (name: string) => name, get: () => ({}) },
		} as unknown as Env;

		const response = await app.request('/api/guilds', { headers: { cookie: `dm_session=${token}` } }, env, executionCtx);
		expect(response.status).toBe(200);
		await expect(response.json()).resolves.toEqual({
			guilds: [
				{ id: '3', name: 'Alpha', icon: null },
				{ id: '2', name: 'Beta', icon: 'hash' },
			],
		});
		vi.unstubAllGlobals();
	});

	it('/auth/me は管理できるギルドを返す', async () => {
		const { signSession } = await import('./auth/session');
		const env = { SESSION_SECRET: 'test-secret' } as unknown as Env;
		const token = await signSession('test-secret', {
			userId: 'u1',
			name: 'okazu',
			inGuild: true,
			managedGuildIds: ['1', '2'],
			exp: Date.now() + 60_000,
		});

		const response = await app.request('/auth/me', { headers: { cookie: `dm_session=${token}` } }, env, executionCtx);
		expect(response.status).toBe(200);
		const body = (await response.json()) as { user: Record<string, unknown> };
		expect(body.user).toMatchObject({ id: 'u1', name: 'okazu', inGuild: true, managedGuildIds: ['1', '2'] });
		expect(body.user).not.toHaveProperty('canManage');
	});

	it('承認 API はセッションが無ければ 401', async () => {
		const response = await app.request(`/api/g/${GUILD_ID}/pending/pa_1/approve`, { method: 'POST' }, {} as Env, executionCtx);
		expect(response.status).toBe(401);
	});

	it('承認 API はセッションがあれば dispatch を通る（対象が無ければ 400）', async () => {
		const { signSession } = await import('./auth/session');
		const token = await signSession('test-secret', {
			userId: 'admin',
			name: 'admin',
			managedGuildIds: [GUILD_ID],
			exp: Date.now() + 60_000,
		});
		const env = {
			SESSION_SECRET: 'test-secret',
			DISCORD_BOT_TOKEN: 'dummy',
			DISCORD_GUILD_ID: GUILD_ID,
			GUILD_AGENT: {
				idFromName: (name: string) => name,
				get: () => ({
					getPending: async () => null,
					recordAudit: async () => {},
				}),
			},
		} as unknown as Env;

		const response = await app.request(
			`/api/g/${GUILD_ID}/pending/pa_missing/approve`,
			{ method: 'POST', headers: { cookie: `dm_session=${token}` } },
			env,
			executionCtx,
		);
		expect(response.status).toBe(400);
		const body = (await response.json()) as { ok: boolean; message: string };
		expect(body.ok).toBe(false);
		expect(body.message).toContain('見つかりません');
	});

	it('承認で実行した action が失敗したら 4xx を返し、成否を監査に残す', async () => {
		const { signSession } = await import('./auth/session');
		const token = await signSession('test-secret', {
			userId: 'admin',
			name: 'admin',
			managedGuildIds: [GUILD_ID],
			exp: Date.now() + 60_000,
		});
		const discordId = '111111111111111111';
		const pending = {
			id: 'pa_grade',
			actionId: 'member.grade',
			input: { user: discordId, grade: 3 },
			fields: [],
			summary: '学年の変更',
			requestedBy: 'admin',
			requestedAt: 1,
			expiresAt: Date.now() + 60_000,
			state: 'open',
			resolvedBy: null,
			resolvedAt: null,
		};
		const recordAudit = vi.fn(async () => {});
		const env = {
			SESSION_SECRET: 'test-secret',
			DISCORD_BOT_TOKEN: 'dummy',
			DISCORD_GUILD_ID: GUILD_ID,
			GUILD_AGENT: {
				idFromName: (name: string) => name,
				get: () => ({
					getPending: async () => pending,
					resolvePending: async () => true,
					recordAudit,
					setMemberGrade: async () => null,
				}),
			},
		} as unknown as Env;

		const response = await app.request(
			`/api/g/${GUILD_ID}/pending/${pending.id}/approve`,
			{ method: 'POST', headers: { cookie: `dm_session=${token}` } },
			env,
			executionCtx,
		);

		expect(response.status).toBe(400);
		const body = (await response.json()) as { ok: boolean; message: string };
		expect(body.ok).toBe(false);
		expect(body.message).toContain('登録されていません');
		expect(recordAudit).toHaveBeenCalledWith({
			actorId: 'admin',
			action: 'pending.approve',
			target: 'member.grade',
			detail: { pendingId: pending.id },
		});
		expect(recordAudit).toHaveBeenCalledWith({
			actorId: 'admin',
			action: 'member.grade',
			target: discordId,
			detail: { ok: false, code: 'invalid' },
		});
	});

	it('承認 API は defer があれば時間のかかる承認を裏で続ける', async () => {
		const { signSession } = await import('./auth/session');
		const token = await signSession('test-secret', {
			userId: 'admin',
			name: 'admin',
			managedGuildIds: [GUILD_ID],
			exp: Date.now() + 60_000,
		});
		const campaign = { fiscalYear: 2026, startedAt: 1, deadlineAt: 2_000, closedAt: null, origin: 'http://localhost' };
		const pending = {
			id: 'pa_background',
			actionId: 'year.rollover.start',
			input: { fiscal_year: 2026 },
			fields: [],
			summary: '2026年度の進級確認',
			requestedBy: 'admin',
			requestedAt: 1,
			expiresAt: Date.now() + 60_000,
			state: 'open',
			resolvedBy: null,
			resolvedAt: null,
		};
		const startPromotionCampaign = vi.fn(async () => ({ created: true, campaign, targets: [] }));
		const recordAudit = vi.fn(async () => {});
		const env = {
			SESSION_SECRET: 'test-secret',
			DISCORD_BOT_TOKEN: 'dummy',
			DISCORD_GUILD_ID: GUILD_ID,
			GUILD_AGENT: {
				idFromName: (name: string) => name,
				get: () => ({
					getPending: async () => pending,
					resolvePending: async () => true,
					recordAudit,
					closeExpiredPromotionCampaign: async () => null,
					startPromotionCampaign,
					enqueueRoleResync: async () => ({ enqueued: 0 }),
				}),
			},
		} as unknown as Env;
		const tasks: Promise<unknown>[] = [];

		const response = await app.request(
			`/api/g/${GUILD_ID}/pending/${pending.id}/approve`,
			{ method: 'POST', headers: { cookie: `dm_session=${token}` } },
			env,
			{ waitUntil: (task: Promise<unknown>) => tasks.push(task) } as unknown as ExecutionContext,
		);

		expect(response.status).toBe(200);
		const body = (await response.json()) as { ok: boolean; message: string };
		expect(body.ok).toBe(true);
		expect(body.message).toContain('裏で続けます');
		expect(tasks).toHaveLength(1);

		await Promise.all(tasks);
		expect(startPromotionCampaign).toHaveBeenCalledTimes(1);
	});

	it('ExecutionContext が無くても承認 API は同期で処理する', async () => {
		const { signSession } = await import('./auth/session');
		const token = await signSession('test-secret', {
			userId: 'admin',
			name: 'admin',
			managedGuildIds: [GUILD_ID],
			exp: Date.now() + 60_000,
		});
		const campaign = { fiscalYear: 2026, startedAt: 1, deadlineAt: 2_000, closedAt: null, origin: 'http://localhost' };
		const pending = {
			id: 'pa_sync',
			actionId: 'year.rollover.start',
			input: { fiscal_year: 2026 },
			fields: [],
			summary: '2026年度の進級確認',
			requestedBy: 'admin',
			requestedAt: 1,
			expiresAt: Date.now() + 60_000,
			state: 'open',
			resolvedBy: null,
			resolvedAt: null,
		};
		const startPromotionCampaign = vi.fn(async () => ({ created: true, campaign, targets: [] }));
		const env = {
			SESSION_SECRET: 'test-secret',
			DISCORD_BOT_TOKEN: 'dummy',
			DISCORD_GUILD_ID: GUILD_ID,
			GUILD_AGENT: {
				idFromName: (name: string) => name,
				get: () => ({
					getPending: async () => pending,
					resolvePending: async () => true,
					recordAudit: async () => {},
					closeExpiredPromotionCampaign: async () => null,
					startPromotionCampaign,
					enqueueRoleResync: async () => ({ enqueued: 0 }),
				}),
			},
		} as unknown as Env;

		const response = await app.request(
			`/api/g/${GUILD_ID}/pending/${pending.id}/approve`,
			{ method: 'POST', headers: { cookie: `dm_session=${token}` } },
			env,
		);

		expect(response.status).toBe(200);
		const body = (await response.json()) as { ok: boolean; message: string };
		expect(body.ok).toBe(true);
		expect(body.message).toContain('一括進級を適用しました');
		expect(startPromotionCampaign).toHaveBeenCalledWith(2026, expect.any(Number), 'http://localhost');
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

		const guildsStub = (guilds: unknown[], scope = 'identify guilds') =>
			vi.fn(async (input: RequestInfo | URL) => {
				const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
				if (url.endsWith('/oauth2/token')) return new Response(JSON.stringify({ access_token: 'at', scope }), { status: 200 });
				if (url.endsWith('/users/@me'))
					return new Response(JSON.stringify({ id: 'u1', username: 'okazu', global_name: 'OKAZU' }), { status: 200 });
				if (url.includes('/users/@me/guilds')) return new Response(JSON.stringify(guilds), { status: 200 });
				if (url.includes('/guilds/1/members/u1')) return new Response(JSON.stringify({ roles: [] }), { status: 200 });
				return new Response('nope', { status: 500 });
			});

		it('管理者なら session cookie を発行して / に戻す', async () => {
			vi.stubGlobal('fetch', guildsStub([{ id: '1', name: 'MCC', owner: true, permissions: '0' }]));
			const response = await callback(nonceA, stateCookie(nonceA));
			expect(response.headers.get('location')).toBe('/');
			expect(response.headers.get('set-cookie')).toContain('dm_session=');
			expect(response.headers.get('set-cookie')).toContain('dm_oauth_state=;');
		});

		it('オーナー / ADMINISTRATOR / MANAGE_GUILD のギルドを managedGuildIds に載せる', async () => {
			const cases = [
				{ label: 'オーナー', owner: true, permissions: '0' },
				{ label: 'ADMINISTRATOR', owner: false, permissions: String(ADMINISTRATOR) },
				{ label: 'MANAGE_GUILD', owner: false, permissions: String(MANAGE_GUILD) },
			];
			for (const { label, owner, permissions } of cases) {
				vi.stubGlobal('fetch', guildsStub([{ id: '1', name: 'MCC', owner, permissions }]));
				const response = await callback(nonceA, stateCookie(nonceA));
				expect(response.headers.get('location'), label).toBe('/');
				expect((await sessionFrom(response))?.managedGuildIds, label).toEqual(['1']);
				vi.unstubAllGlobals();
			}
		});

		it('管理権限が無ければ dashboard に入れず login=forbidden に戻す', async () => {
			vi.stubGlobal('fetch', guildsStub([{ id: '1', name: 'MCC', owner: false, permissions: '1024' }]));
			const response = await callback(nonceA, stateCookie(nonceA));
			expect(response.headers.get('location')).toBe('/?login=forbidden');
			expect(response.headers.get('set-cookie') ?? '').not.toContain('dm_session=');
		});

		it('guilds スコープが無ければ dashboard のセッションを発行せず login=scope に戻す', async () => {
			vi.stubGlobal('fetch', guildsStub([], 'identify'));
			const response = await callback(nonceA, stateCookie(nonceA));
			expect(response.headers.get('location')).toBe('/?login=scope');
			expect(response.headers.get('set-cookie') ?? '').not.toContain('dm_session=');
		});

		async function sessionFrom(response: Response) {
			const { verifySession } = await import('./auth/session');
			const cookie = response.headers.get('set-cookie') ?? '';
			const match = /dm_session=([^;]+)/.exec(cookie);
			return match?.[1] ? verifySession('sess', match[1]) : null;
		}

		it('guilds スコープで参加を確認し、入部フォームへ戻す', async () => {
			vi.stubGlobal('fetch', guildsStub([{ id: '1', name: 'MCC', owner: false, permissions: '0' }]));
			const response = await app.request(
				`https://example.com/auth/callback?code=code&state=${nonceA}`,
				{ headers: { cookie: stateCookie(nonceA, '/apply') } },
				env,
				executionCtx,
			);
			expect(response.headers.get('location')).toBe('/apply');
			const session = await sessionFrom(response);
			expect(session?.inGuild).toBe(true);
			expect(session?.managedGuildIds).toEqual([]);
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
					if (url.includes('/users/@me/guilds')) return new Response(JSON.stringify([]), { status: 200 });
					if (url.endsWith('/guilds/1/members/u1')) return new Response(JSON.stringify({ roles: [] }), { status: 200 });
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

		it('guilds スコープが付いていなければ未参加にせず、入部フォームは連携し直しへ回す', async () => {
			vi.stubGlobal('fetch', guildsStub([], 'identify'));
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
	const settings = { fiscalStartMonth: 4, maxGrade: 10, gradeRoleIds: { 2: roleId }, approvalChannelId: null };
	const queue = { queued: 3, done: 1, failed: 0, resyncing: 2, resyncFailed: 1 };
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
		const saved = { ...settings, gradeRoleIds: { ...settings.gradeRoleIds } as Record<number, string> };
		const setGradeRole = vi.fn(async (grade: number, id: string) => {
			saved.gradeRoleIds[grade] = id;
			return { settings: saved, conflictGrade: null, enqueued: 1 };
		});
		const clearGradeRole = vi.fn(async () => ({ settings: saved, enqueued: 1 }));
		const syncMemberRoles = vi.fn(async () => ({ queued: 1 }));
		const enqueueRoleResync = vi.fn(async () => ({ enqueued: members.length, clearedRoles: 0 }));
		const roleQueueStatus = vi.fn(async () => queue);
		const listRoleJobs = vi.fn(roleJobs);
		const listMembers = vi.fn(async () => members);
		const recordAudit = vi.fn(async () => {});
		const getSettings = vi.fn(async () => saved);
		const env = {
			DASHBOARD_TOKEN: 'secret',
			DISCORD_BOT_TOKEN: 'bot',
			DISCORD_GUILD_ID: GUILD_ID,
			GUILD_AGENT: {
				idFromName: (name: string) => name,
				get: () => ({
					setGradeRole,
					clearGradeRole,
					getSettings,
					syncMemberRoles,
					enqueueRoleResync,
					roleQueueStatus,
					listRoleJobs,
					listMembers,
					recordAudit,
				}),
			},
		} as unknown as Env;
		return {
			env,
			setGradeRole,
			clearGradeRole,
			getSettings,
			syncMemberRoles,
			enqueueRoleResync,
			roleQueueStatus,
			listRoleJobs,
			listMembers,
			recordAudit,
		};
	}

	function tokenRequest(path: string, init: RequestInit = {}) {
		const headers = new Headers(init.headers);
		headers.set('authorization', 'Bearer secret');
		return app.request(path.replace('/api', `/api/g/${GUILD_ID}`), { ...init, headers }, tokenEnv().env, executionCtx);
	}

	function stubGuildRoles(roles: { id: string; managed?: boolean }[]) {
		vi.stubGlobal(
			'fetch',
			vi.fn(async (input: RequestInfo | URL) => {
				const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
				if (!url.endsWith(`/guilds/${GUILD_ID}/roles`)) return new Response('unexpected request', { status: 500 });
				return new Response(
					JSON.stringify(roles.map((role) => ({ id: role.id, name: `role-${role.id}`, managed: role.managed ?? false }))),
					{ status: 200, headers: { 'content-type': 'application/json' } },
				);
			}),
		);
	}

	it('未認証は新しい書き込みエンドポイントでも 401', async () => {
		const requests = [
			{ path: `/api/g/${GUILD_ID}/settings/grade-roles/2`, method: 'PUT', body: JSON.stringify({ roleId }) },
			{ path: `/api/g/${GUILD_ID}/settings/grade-roles/2`, method: 'DELETE' },
			{ path: `/api/g/${GUILD_ID}/members/${roleId}/sync-roles`, method: 'POST' },
			{ path: `/api/g/${GUILD_ID}/sync-roles`, method: 'POST' },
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
		const invalidGrades = ['0', '7', '9', '11', '2.5', 'abc', '1e1', '0x1'];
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

		for (const grade of ['0', '100', 'abc']) {
			const invalidDelete = await tokenRequest(`/api/settings/grade-roles/${grade}`, { method: 'DELETE' });
			expect(invalidDelete.status, grade).toBe(400);
		}
	});

	it('PUT /api/settings/grade-roles/:grade は action 経由で設定し、監査ログを残す', async () => {
		stubGuildRoles([{ id: roleId }]);
		const { env, setGradeRole, getSettings, recordAudit } = tokenEnv();
		const response = await app.request(
			`/api/g/${GUILD_ID}/settings/grade-roles/2`,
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
		expect(getSettings).toHaveBeenCalledTimes(1);
		expect(recordAudit).toHaveBeenCalledWith({
			actorId: 'token',
			action: 'member.roles.set',
			target: '2',
			detail: { ok: true },
		});
	});

	it('PUT /api/settings/grade-roles/:grade は存在しないロールを 400 で弾く', async () => {
		stubGuildRoles([]);
		const { env, setGradeRole, recordAudit } = tokenEnv();
		const response = await app.request(
			`/api/g/${GUILD_ID}/settings/grade-roles/2`,
			{
				method: 'PUT',
				headers: { authorization: 'Bearer secret', 'content-type': 'application/json' },
				body: JSON.stringify({ roleId }),
			},
			env,
			executionCtx,
		);
		expect(response.status).toBe(400);
		await expect(response.json()).resolves.toMatchObject({ error: expect.stringContaining('このサーバーにありません') });
		expect(setGradeRole).not.toHaveBeenCalled();
		expect(recordAudit).toHaveBeenCalledWith({
			actorId: 'token',
			action: 'member.roles.set',
			target: '2',
			detail: { ok: false, code: 'invalid' },
		});
	});

	it('DELETE /api/settings/grade-roles/:grade は action 経由で対応を削除する', async () => {
		const { env, clearGradeRole, getSettings, recordAudit } = tokenEnv();
		const response = await app.request(
			`/api/g/${GUILD_ID}/settings/grade-roles/2`,
			{ method: 'DELETE', headers: { authorization: 'Bearer secret' } },
			env,
			executionCtx,
		);
		expect(response.status).toBe(200);
		await expect(response.json()).resolves.toEqual({ settings });
		expect(clearGradeRole).toHaveBeenCalledWith(2);
		expect(getSettings).toHaveBeenCalledTimes(1);
		expect(recordAudit).toHaveBeenCalledWith({
			actorId: 'token',
			action: 'member.roles.clear',
			target: '2',
			detail: { ok: true },
		});
	});

	it('GET /api/role-queue は件数と jobs を返す', async () => {
		const { env, roleQueueStatus, listRoleJobs } = tokenEnv();
		const response = await app.request(`/api/g/${GUILD_ID}/role-queue`, { headers: { authorization: 'Bearer secret' } }, env, executionCtx);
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

		const response = await app.request(`/api/g/${GUILD_ID}/role-queue`, { headers: { authorization: 'Bearer secret' } }, env, executionCtx);
		expect(response.status).toBe(200);
		const body = (await response.json()) as { jobs: { id: string }[] };
		expect(body.jobs.map((job) => job.id)).toEqual([
			...failedJobs.slice(0, 10).map((job) => job.id),
			...recentJobs.slice(2, 12).map((job) => job.id),
		]);
	});

	it('POST /api/members/:discordId/sync-roles は1人分をキューに追加して状態を返す', async () => {
		const { env, syncMemberRoles, roleQueueStatus } = tokenEnv();
		const response = await app.request(
			`/api/g/${GUILD_ID}/members/${roleId}/sync-roles`,
			{ method: 'POST', headers: { authorization: 'Bearer secret' } },
			env,
			executionCtx,
		);
		expect(response.status).toBe(200);
		await expect(response.json()).resolves.toEqual({ queued: 1, status: queue });
		expect(syncMemberRoles).toHaveBeenCalledWith(roleId);
		expect(roleQueueStatus).toHaveBeenCalledTimes(1);
	});

	it('GET /api/roles は @everyone と連携アプリのロール、bot より上のロールを除いて返す', async () => {
		const { env } = tokenEnv();
		const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
			const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
			if (url.endsWith('/users/@me')) {
				return new Response(JSON.stringify({ id: 'bot-id' }), { status: 200, headers: { 'content-type': 'application/json' } });
			}
			if (url.endsWith(`/guilds/${GUILD_ID}/members/bot-id`)) {
				return new Response(JSON.stringify({ roles: ['r2'] }), { status: 200, headers: { 'content-type': 'application/json' } });
			}
			return new Response(
				JSON.stringify([
					{ id: GUILD_ID, name: '@everyone', position: 0, managed: false, colors: { primary_color: 0 } },
					{ id: 'r1', name: '学部1年', position: 1, managed: false, colors: { primary_color: 0 } },
					{ id: 'r2', name: 'BOT', position: 9, managed: true, colors: { primary_color: 0 } },
					{ id: 'r3', name: '運営', position: 5, managed: false, colors: { primary_color: 5_797_746 } },
					{ id: 'r4', name: '管理者', position: 12, managed: false, colors: { primary_color: 0 } },
				]),
				{ status: 200, headers: { 'content-type': 'application/json' } },
			);
		});
		vi.stubGlobal('fetch', fetchMock);

		const response = await app.request(`/api/g/${GUILD_ID}/roles`, { headers: { authorization: 'Bearer secret' } }, env, executionCtx);
		expect(response.status).toBe(200);
		await expect(response.json()).resolves.toEqual({
			roles: [
				{ id: 'r3', name: '運営', color: 5_797_746, position: 5 },
				{ id: 'r1', name: '学部1年', color: 0, position: 1 },
			],
			// 設定に対応が残っているが、ギルドのロール一覧には無い（削除済み）。
			missingGradeRoles: [{ grade: 2, roleId }],
		});
		expect(fetchMock.mock.calls.map(([input]) => input)).toEqual([
			`https://discord.com/api/v10/guilds/${GUILD_ID}/roles`,
			'https://discord.com/api/v10/users/@me',
			`https://discord.com/api/v10/guilds/${GUILD_ID}/members/bot-id`,
		]);
	});

	it('GET /api/roles は Discord が落ちたら 502 で理由を返す', async () => {
		const { env } = tokenEnv();
		vi.stubGlobal(
			'fetch',
			vi.fn(async () => new Response('boom', { status: 500 })),
		);

		const response = await app.request(`/api/g/${GUILD_ID}/roles`, { headers: { authorization: 'Bearer secret' } }, env, executionCtx);
		expect(response.status).toBe(502);
		await expect(response.json()).resolves.toEqual({ error: 'failed to fetch guild roles' });
	});

	it('GET /api/roles は未認証なら 401', async () => {
		const response = await app.request(`/api/g/${GUILD_ID}/roles`, undefined, {} as Env, executionCtx);
		expect(response.status).toBe(401);
	});

	it('POST /api/sync-roles は在籍メンバー全員を再同期キューに追加する', async () => {
		const { env, enqueueRoleResync, roleQueueStatus, syncMemberRoles } = tokenEnv([
			{ discordId: '111111111111111111' },
			{ discordId: '222222222222222222' },
		]);
		const response = await app.request(
			`/api/g/${GUILD_ID}/sync-roles`,
			{ method: 'POST', headers: { authorization: 'Bearer secret' } },
			env,
			executionCtx,
		);
		expect(response.status).toBe(200);
		await expect(response.json()).resolves.toEqual({ enqueued: 2, clearedRoles: 0, status: queue });
		expect(enqueueRoleResync).toHaveBeenCalledTimes(1);
		expect(syncMemberRoles).not.toHaveBeenCalled();
		expect(roleQueueStatus).toHaveBeenCalledTimes(1);
	});
});

describe('アシスタント API', () => {
	function assistantEnv(ask: (message: string) => Promise<unknown>) {
		const call = vi.fn(ask);
		const names: string[] = [];
		const env = {
			DASHBOARD_TOKEN: 'secret',
			DISCORD_GUILD_ID: GUILD_ID,
			GUILD_AGENT: { idFromName: (name: string) => name, get: () => ({}) },
			GUILD_ASSISTANT: {
				idFromName: (name: string) => {
					names.push(name);
					return name;
				},
				get: () => ({ ask: call }),
			},
		} as unknown as Env;
		return { env, call, names };
	}

	function postAssistant(env: Env, body: unknown, headers: Record<string, string> = {}) {
		return app.request(
			`/api/g/${GUILD_ID}/assistant`,
			{
				method: 'POST',
				headers: { 'content-type': 'application/json', ...headers },
				body: JSON.stringify(body),
			},
			env,
			executionCtx,
		);
	}

	it('未認証は 401', async () => {
		const { env, call } = assistantEnv(async () => ({ reply: '', actions: [] }));
		const response = await postAssistant(env, { message: 'こんにちは' });
		expect(response.status).toBe(401);
		expect(call).not.toHaveBeenCalled();
	});

	it('actor を含む DO 名で呼び、reply を返す', async () => {
		const { env, call, names } = assistantEnv(async () => ({ reply: 'OK', actions: [{ id: 'member.list', ok: true, pendingId: null }] }));
		const response = await postAssistant(env, { message: '一覧して' }, { authorization: 'Bearer secret' });

		expect(response.status).toBe(200);
		await expect(response.json()).resolves.toEqual({ reply: 'OK', actions: [{ id: 'member.list', ok: true, pendingId: null }] });
		expect(names).toEqual([`assistant:${GUILD_ID}:token`]);
		expect(call).toHaveBeenCalledWith('一覧して');
	});

	it('実行中なら 409 busy', async () => {
		const { env } = assistantEnv(async () => ({ busy: true }));
		const response = await postAssistant(env, { message: '一覧して' }, { authorization: 'Bearer secret' });

		expect(response.status).toBe(409);
		await expect(response.json()).resolves.toEqual({ error: 'busy' });
	});
});
