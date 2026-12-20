import { afterEach, describe, expect, it, vi } from 'vitest';
import { app } from './app';
import { actionInputSignatureOf, getAction } from './actions/registry';
import { ADMINISTRATOR, MANAGE_GUILD } from './discord/permissions';
import { guildRoleCatalog } from './discord/roles';
import { discordRestFor } from './discord/rest';
import { bytesToHex } from './lib/hex';
import { signSession } from './auth/session';

const GUILD_ID = '900000000000000001';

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

	it('設定したサーバー以外の interaction は受け付けない', async () => {
		const payload = JSON.stringify({
			id: '1',
			application_id: '2',
			token: 't',
			version: 1,
			type: 2,
			guild_id: '999999999999999999',
			data: { id: '3', name: 'member', type: 1 },
			member: { user: { id: 'u1', username: 'okazu' }, roles: [], permissions: '0' },
			app_permissions: '0',
		});
		const { request, env } = await signedRequest(payload);
		const response = await app.request(request, undefined, env, executionCtx);
		expect(response.status).toBe(200);
		const body = await response.json();
		expect(body).toMatchObject({ type: 4 });
		expect(JSON.stringify(body)).toContain('別のサーバー専用');
	});

	it('app を読み込むだけで action が registry に載る（本番バンドルの登録漏れ防止）', () => {
		expect(getAction('member.whoami')).toBeDefined();
		expect(getAction('year.rollover')).toBeDefined();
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
				STORE: {
					idFromName: (name: string) => name,
					get: () => ({
						listDashboardMembers: async () => {
							throw new Error('boom');
						},
					}),
				},
			} as unknown as Env;

			const response = await app.request(`/api/members`, { headers: { authorization: 'Bearer secret' } }, env, executionCtx);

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
			username: 'okazu',
			avatar: null,
			inGuild: true,
			canManage: true,
			exp: Date.now() + 60_000,
		});
		const env = {
			SESSION_SECRET: 'test-secret',
			DISCORD_GUILD_ID: GUILD_ID,
			STORE: {
				idFromName: (name: string) => name,
				get: () => ({ listDashboardMembers: async () => [], listPending: async () => [] }),
			},
		} as unknown as Env;

		const response = await app.request('/api/members', { headers: { cookie: `dm_session=${token}` } }, env, executionCtx);
		expect(response.status).toBe(200);
		await expect(response.json()).resolves.toEqual({ members: [] });
	});

	it('管理権限が無ければ /api は 403（登録情報を漏らさない）', async () => {
		const { signSession } = await import('./auth/session');
		const env = {
			SESSION_SECRET: 'test-secret',
			DISCORD_GUILD_ID: GUILD_ID,
			STORE: { idFromName: (name: string) => name, get: () => ({}) },
		} as unknown as Env;

		const member = await signSession('test-secret', {
			userId: 'u1',
			name: 'okazu',
			username: 'okazu',
			avatar: null,
			inGuild: true,
			canManage: false,
			exp: Date.now() + 60_000,
		});
		const forbidden = await app.request('/api/members', { headers: { cookie: `dm_session=${member}` } }, env, executionCtx);
		expect(forbidden.status).toBe(403);
		await expect(forbidden.json()).resolves.toEqual({ error: 'forbidden', login: '/auth/login' });

		const legacy = await signSession('test-secret', { userId: 'u1', name: 'okazu', canManage: true, exp: Date.now() + 60_000 } as never);
		const legacyResponse = await app.request('/api/members', { headers: { cookie: `dm_session=${legacy}` } }, env, executionCtx);
		expect(legacyResponse.status).toBe(401);

		const applyEnv = {
			...env,
			STORE: { idFromName: (name: string) => name, get: () => ({ getMember: async () => null, listApplyPending: async () => [] }) },
		} as unknown as Env;
		const apply = await app.request('/api/apply', { headers: { cookie: `dm_session=${member}` } }, applyEnv, executionCtx);
		expect(apply.status).not.toBe(403);
	});

	it('Bearer トークンは /api を通る', async () => {
		const env = {
			DASHBOARD_TOKEN: 'secret',
			DISCORD_GUILD_ID: GUILD_ID,
			STORE: { idFromName: (name: string) => name, get: () => ({ listDashboardMembers: async () => [] }) },
		} as unknown as Env;
		const response = await app.request('/api/members', { headers: { authorization: 'Bearer secret' } }, env, executionCtx);
		expect(response.status).toBe(200);
		await expect(response.json()).resolves.toEqual({ members: [] });
	});

	it('/auth/me は管理権限を返す', async () => {
		const { signSession } = await import('./auth/session');
		const env = { SESSION_SECRET: 'test-secret' } as unknown as Env;
		const token = await signSession('test-secret', {
			userId: 'u1',
			name: 'okazu',
			username: 'okazu',
			avatar: 'avatar-hash',
			inGuild: true,
			canManage: true,
			exp: Date.now() + 60_000,
		});

		const response = await app.request('/auth/me', { headers: { cookie: `dm_session=${token}` } }, env, executionCtx);
		expect(response.status).toBe(200);
		const body = (await response.json()) as { user: Record<string, unknown> };
		expect(body.user).toMatchObject({
			id: 'u1',
			username: 'okazu',
			avatarUrl: 'https://cdn.discordapp.com/avatars/u1/avatar-hash.png?size=64',
			name: 'okazu',
			inGuild: true,
			canManage: true,
		});
	});

	it('/auth/me はサーバー未参加と参加未確認を区別する', async () => {
		const { signSession } = await import('./auth/session');
		const env = { SESSION_SECRET: 'test-secret' } as unknown as Env;
		const me = async (inGuild: boolean | null) => {
			const token = await signSession('test-secret', {
				userId: 'u1',
				name: 'okazu',
				username: 'okazu',
				avatar: null,
				inGuild,
				canManage: false,
				exp: Date.now() + 60_000,
			});
			const response = await app.request('/auth/me', { headers: { cookie: `dm_session=${token}` } }, env, executionCtx);
			const body = (await response.json()) as { user: Record<string, unknown> };
			return body.user.inGuild;
		};

		await expect(me(false)).resolves.toBe(false);
		await expect(me(null)).resolves.toBeNull();
	});

	it('承認 API はセッションが無ければ 401', async () => {
		const response = await app.request('/api/pending/pa_1/approve', { method: 'POST' }, {} as Env, executionCtx);
		expect(response.status).toBe(401);
	});

	it('承認 API はセッションがあれば dispatch を通る（対象が無ければ 400）', async () => {
		const { signSession } = await import('./auth/session');
		const token = await signSession('test-secret', {
			userId: 'admin',
			name: 'admin',
			username: 'admin',
			avatar: null,
			inGuild: true,
			canManage: true,
			exp: Date.now() + 60_000,
		});
		const env = {
			SESSION_SECRET: 'test-secret',
			DISCORD_BOT_TOKEN: 'dummy',
			DISCORD_GUILD_ID: GUILD_ID,
			STORE: {
				idFromName: (name: string) => name,
				get: () => ({
					getPending: async () => null,
					recordAudit: async () => {},
				}),
			},
		} as unknown as Env;

		const response = await app.request(
			`/api/pending/pa_missing/approve`,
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
			username: 'admin',
			avatar: null,
			inGuild: true,
			canManage: true,
			exp: Date.now() + 60_000,
		});
		const discordId = '111111111111111111';
		const pending = {
			id: 'pa_grade',
			actionId: 'member.grade',
			input: { user: discordId, grade: 3 },
			inputSignature: actionInputSignatureOf('member.grade'),
			fields: [{ label: '対象', value: `<@${discordId}>` }],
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
			STORE: {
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
			`/api/pending/${pending.id}/approve`,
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
			username: 'admin',
			avatar: null,
			inGuild: true,
			canManage: true,
			exp: Date.now() + 60_000,
		});
		const campaign = { fiscalYear: 2026, startedAt: 1, deadlineAt: 2_000, closedAt: null, origin: 'http://localhost' };
		const pending = {
			id: 'pa_background',
			actionId: 'year.rollover.start',
			input: { fiscal_year: 2026 },
			inputSignature: actionInputSignatureOf('year.rollover.start'),
			fields: [{ label: '申請の種類', value: '一括進級' }],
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
			STORE: {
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
			`/api/pending/${pending.id}/approve`,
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
			username: 'admin',
			avatar: null,
			inGuild: true,
			canManage: true,
			exp: Date.now() + 60_000,
		});
		const campaign = { fiscalYear: 2026, startedAt: 1, deadlineAt: 2_000, closedAt: null, origin: 'http://localhost' };
		const pending = {
			id: 'pa_sync',
			actionId: 'year.rollover.start',
			input: { fiscal_year: 2026 },
			inputSignature: actionInputSignatureOf('year.rollover.start'),
			fields: [{ label: '申請の種類', value: '一括進級' }],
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
			STORE: {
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
			`/api/pending/${pending.id}/approve`,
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
			{ DISCORD_APPLICATION_ID: 'app', DISCORD_CLIENT_SECRET: 'sec', SESSION_SECRET: 'sess', DISCORD_BOT_TOKEN: 'bot' } as unknown as Env,
			executionCtx,
		);
		expect(response.status).toBe(302);
		const location = response.headers.get('location') ?? '';
		expect(location.startsWith('https://discord.com/oauth2/authorize?')).toBe(true);
		expect(location).toContain('client_id=app');
		expect(location).toContain('scope=identify');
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

		const discordStub = (
			options: {
				ownerId?: string;
				memberRoles?: string[];
				roles?: { id: string; permissions: string }[];
				memberStatus?: number;
			} = {},
		) =>
			vi.fn(async (input: RequestInfo | URL) => {
				const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
				if (url.endsWith('/oauth2/token')) return new Response(JSON.stringify({ access_token: 'at' }), { status: 200 });
				if (url.endsWith('/users/@me'))
					return new Response(JSON.stringify({ id: 'u1', username: 'okazu', global_name: 'OKAZU', avatar: 'avatar-hash' }), {
						status: 200,
					});
				if (url.endsWith('/guilds/1/members/u1')) {
					if (options.memberStatus === 404) return new Response('Unknown Member', { status: 404 });
					return new Response(JSON.stringify({ roles: options.memberRoles ?? [] }), { status: 200 });
				}
				if (url.endsWith('/guilds/1'))
					return new Response(JSON.stringify({ id: '1', owner_id: options.ownerId ?? 'other' }), { status: 200 });
				if (url.endsWith('/guilds/1/roles')) {
					return new Response(JSON.stringify(options.roles ?? [{ id: '1', permissions: '0' }]), { status: 200 });
				}
				return new Response('nope', { status: 500 });
			});

		it('管理者なら session cookie を発行して / に戻す', async () => {
			vi.stubGlobal('fetch', discordStub({ ownerId: 'u1' }));
			const response = await callback(nonceA, stateCookie(nonceA));
			expect(response.headers.get('location')).toBe('/');
			expect(response.headers.get('set-cookie')).toContain('dm_session=');
			expect(response.headers.get('set-cookie')).toContain('dm_oauth_state=;');
			const session = await sessionFrom(response);
			expect(session?.username).toBe('okazu');
			expect(session?.avatar).toBe('avatar-hash');
		});

		it('next が /settings なら設定ページへ戻す', async () => {
			vi.stubGlobal('fetch', discordStub({ ownerId: 'u1' }));
			const response = await callback(nonceA, stateCookie(nonceA, '/settings'));
			expect(response.headers.get('location')).toBe('/settings');
			expect(response.headers.get('set-cookie')).toContain('dm_session=');
		});

		it('オーナー / ADMINISTRATOR / MANAGE_GUILD を管理者として扱う', async () => {
			const cases = [
				{ label: 'オーナー', options: { ownerId: 'u1' } },
				{
					label: 'ADMINISTRATOR',
					options: {
						memberRoles: ['r1'],
						roles: [
							{ id: '1', permissions: '0' },
							{ id: 'r1', permissions: String(ADMINISTRATOR) },
						],
					},
				},
				{
					label: 'MANAGE_GUILD',
					options: {
						memberRoles: ['r1'],
						roles: [
							{ id: '1', permissions: '0' },
							{ id: 'r1', permissions: String(MANAGE_GUILD) },
						],
					},
				},
			];
			for (const { label, options } of cases) {
				vi.stubGlobal('fetch', discordStub(options));
				const response = await callback(nonceA, stateCookie(nonceA));
				expect(response.headers.get('location'), label).toBe('/');
				expect((await sessionFrom(response))?.canManage, label).toBe(true);
				vi.unstubAllGlobals();
			}
		});

		it('管理権限が無ければ dashboard に入れず login=forbidden に戻す', async () => {
			vi.stubGlobal('fetch', discordStub({ roles: [{ id: '1', permissions: '1024' }] }));
			const response = await callback(nonceA, stateCookie(nonceA));
			expect(response.headers.get('location')).toBe('/?login=forbidden');
			expect(response.headers.get('set-cookie') ?? '').not.toContain('dm_session=');
		});

		it('権限を確認できないときは「権限なし」にせず error に戻す', async () => {
			vi.stubGlobal(
				'fetch',
				vi.fn(async (input: RequestInfo | URL) => {
					const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
					if (url.endsWith('/oauth2/token')) return new Response(JSON.stringify({ access_token: 'at' }), { status: 200 });
					if (url.endsWith('/users/@me'))
						return new Response(JSON.stringify({ id: 'u1', username: 'okazu', global_name: 'OKAZU' }), { status: 200 });
					if (url.endsWith('/guilds/1/members/u1')) return new Response(JSON.stringify({ roles: [] }), { status: 200 });
					return new Response('discord is down', { status: 503 });
				}),
			);
			const response = await callback(nonceA, stateCookie(nonceA));
			expect(response.headers.get('location')).toBe('/?login=error&reason=guilds');
			expect(response.headers.get('set-cookie') ?? '').not.toContain('dm_session=');
		});

		async function sessionFrom(response: Response) {
			const { verifySession } = await import('./auth/session');
			const cookie = response.headers.get('set-cookie') ?? '';
			const match = /dm_session=([^;]+)/.exec(cookie);
			return match?.[1] ? verifySession('sess', match[1]) : null;
		}

		it('参加を確認して入部フォームへ戻す', async () => {
			vi.stubGlobal('fetch', discordStub());
			const response = await app.request(
				`https://example.com/auth/callback?code=code&state=${nonceA}`,
				{ headers: { cookie: stateCookie(nonceA, '/apply') } },
				env,
				executionCtx,
			);
			expect(response.headers.get('location')).toBe('/apply');
			const session = await sessionFrom(response);
			expect(session?.inGuild).toBe(true);
			expect(session?.canManage).toBe(false);
		});

		it('bot が 404 を返したら未参加として入部フォームへ戻す', async () => {
			vi.stubGlobal('fetch', discordStub({ memberStatus: 404 }));
			const response = await app.request(
				`https://example.com/auth/callback?code=code&state=${nonceA}`,
				{ headers: { cookie: stateCookie(nonceA, '/apply') } },
				env,
				executionCtx,
			);
			expect(response.headers.get('location')).toBe('/apply?join=required');
			expect((await sessionFrom(response))?.inGuild).toBe(false);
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
		const syncMemberRoles = vi.fn(async () => ({ queued: 1, blocker: null }));
		const applyMemberRoles = vi.fn(async () => ({ blocker: null, added: [], removed: [], queued: 0, error: null }));
		const syncMembers = vi.fn(async (discordId?: string) => ({
			checked: discordId === undefined ? members.length : 1,
			left: 0,
			reactivated: 0,
			enqueued: members.length,
		}));
		const getSyncState = vi.fn(async () => ({ lastSyncedAt: 1_000, lastSyncSource: 'auto' as const }));
		const getMember = vi.fn(async (discordId: string) => ({ discordId }));
		const enqueueRoleResync = vi.fn(async () => ({ enqueued: members.length }));
		const roleQueueStatus = vi.fn(async () => queue);
		const listRoleJobs = vi.fn(roleJobs);
		const listMembers = vi.fn(async () => members);
		const recordAudit = vi.fn(async () => {});
		const getSettings = vi.fn(async () => saved);
		const discordEnv = { DISCORD_BOT_TOKEN: 'bot', DISCORD_GUILD_ID: GUILD_ID } as unknown as Env;
		const getGuildRoleCatalog = vi.fn(async () => {
			const rest = discordRestFor(discordEnv);
			const [roles, bot] = await Promise.all([rest.getGuildRoles(), rest.getCurrentUserGuildMember()]);
			return guildRoleCatalog(roles, rest.guildId, bot.roles);
		});
		const env = {
			SESSION_SECRET: 'test-session-secret',
			DASHBOARD_TOKEN: 'secret',
			DISCORD_BOT_TOKEN: 'bot',
			DISCORD_GUILD_ID: GUILD_ID,
			STORE: {
				idFromName: (name: string) => name,
				get: () => ({
					setGradeRole,
					clearGradeRole,
					getSettings,
					getGuildRoleCatalog,
					syncMemberRoles,
					applyMemberRoles,
					syncMembers,
					getSyncState,
					getMember,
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
			getGuildRoleCatalog,
			syncMemberRoles,
			applyMemberRoles,
			syncMembers,
			getSyncState,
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
		return app.request(path.replace('/api', `/api`), { ...init, headers }, tokenEnv().env, executionCtx);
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
			{ path: `/api/settings/grade-roles/2`, method: 'PUT', body: JSON.stringify({ roleId }) },
			{ path: `/api/settings/grade-roles/2`, method: 'DELETE' },
			{ path: `/api/members/${roleId}/sync`, method: 'POST' },
			{ path: `/api/members/sync`, method: 'POST' },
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
			`/api/settings/grade-roles/2`,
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
		expect(getSettings).not.toHaveBeenCalled();
		expect(recordAudit).toHaveBeenCalledWith({
			actorId: 'token',
			action: 'gradeRole.set',
			target: '2',
			detail: { ok: true, roleId },
		});
	});

	it('PUT /api/settings/grade-roles/:grade は存在しないロールを 400 で弾く', async () => {
		stubGuildRoles([]);
		const { env, setGradeRole, recordAudit } = tokenEnv();
		const response = await app.request(
			`/api/settings/grade-roles/2`,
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
			action: 'gradeRole.set',
			target: '2',
			detail: { ok: false, code: 'invalid', roleId },
		});
	});

	it('DELETE /api/settings/grade-roles/:grade は action 経由で対応を削除する', async () => {
		const { env, clearGradeRole, getSettings, recordAudit } = tokenEnv();
		const response = await app.request(
			`/api/settings/grade-roles/2`,
			{ method: 'DELETE', headers: { authorization: 'Bearer secret' } },
			env,
			executionCtx,
		);
		expect(response.status).toBe(200);
		await expect(response.json()).resolves.toEqual({ settings });
		expect(clearGradeRole).toHaveBeenCalledWith(2);
		expect(getSettings).not.toHaveBeenCalled();
		expect(recordAudit).toHaveBeenCalledWith({
			actorId: 'token',
			action: 'gradeRole.clear',
			target: '2',
			detail: { ok: true },
		});
	});

	it('GET /api/role-queue は件数と jobs を返す', async () => {
		const { env, roleQueueStatus, listRoleJobs } = tokenEnv();
		const response = await app.request(`/api/role-queue`, { headers: { authorization: 'Bearer secret' } }, env, executionCtx);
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

		const response = await app.request(`/api/role-queue`, { headers: { authorization: 'Bearer secret' } }, env, executionCtx);
		expect(response.status).toBe(200);
		const body = (await response.json()) as { jobs: { id: string }[] };
		expect(body.jobs.map((job) => job.id)).toEqual([
			...failedJobs.slice(0, 10).map((job) => job.id),
			...recentJobs.slice(2, 12).map((job) => job.id),
		]);
	});

	it('POST /api/members/:discordId/sync は1人を同期して状態を返す', async () => {
		const { env, syncMembers, roleQueueStatus } = tokenEnv();
		const response = await app.request(
			`/api/members/${roleId}/sync`,
			{ method: 'POST', headers: { authorization: 'Bearer secret' } },
			env,
			executionCtx,
		);
		expect(response.status).toBe(200);
		await expect(response.json()).resolves.toEqual({
			user: roleId,
			checked: 1,
			left: 0,
			reactivated: 0,
			enqueued: 0,
			status: queue,
		});
		expect(syncMembers).toHaveBeenCalledWith(roleId, 'manual');
		expect(roleQueueStatus).toHaveBeenCalledTimes(1);
	});

	it('GET /api/members/sync-status は最終同期とキュー状態を返す', async () => {
		const { env, getSyncState, roleQueueStatus } = tokenEnv();
		const response = await app.request('/api/members/sync-status', { headers: { authorization: 'Bearer secret' } }, env, executionCtx);
		expect(response.status).toBe(200);
		await expect(response.json()).resolves.toEqual({ lastSyncedAt: 1_000, lastSyncSource: 'auto', queue });
		expect(getSyncState).toHaveBeenCalledTimes(1);
		expect(roleQueueStatus).toHaveBeenCalledTimes(1);
	});

	it('OAuth メタデータと動的登録を公開する', async () => {
		const { env } = tokenEnv();

		const resource = await app.request('/.well-known/oauth-protected-resource', {}, env, executionCtx);
		expect(resource.status).toBe(200);
		await expect(resource.json()).resolves.toMatchObject({ authorization_servers: ['http://localhost'] });

		const metadata = await app.request('/.well-known/oauth-authorization-server', {}, env, executionCtx);
		expect(metadata.status).toBe(200);
		await expect(metadata.json()).resolves.toMatchObject({
			authorization_endpoint: 'http://localhost/oauth/authorize',
			token_endpoint: 'http://localhost/oauth/token',
			registration_endpoint: 'http://localhost/oauth/register',
		});

		const registration = await app.request(
			'/oauth/register',
			{
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({ client_name: 'test', redirect_uris: ['https://client.example/callback'] }),
			},
			env,
			executionCtx,
		);
		expect(registration.status).toBe(201);
		await expect(registration.json()).resolves.toMatchObject({ token_endpoint_auth_method: 'none' });
	});

	it('/mcp は共有トークン Bearer を受けず、未認証なら discovery を示す 401 を返す', async () => {
		const { env } = tokenEnv();
		const body = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' });

		const withDashboardToken = await app.request(
			'/mcp',
			{ method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer secret' }, body },
			env,
			executionCtx,
		);
		expect(withDashboardToken.status).toBe(401);
		expect(withDashboardToken.headers.get('www-authenticate')).toContain('oauth-protected-resource');
	});

	it('OAuth フロー（同意→コード→トークン→refresh）で /mcp を呼べる', async () => {
		const { env } = tokenEnv();
		const sessionValue = await signSession('test-session-secret', {
			userId: '999999999999999999',
			name: 'Admin',
			username: 'admin',
			avatar: null,
			inGuild: true,
			canManage: true,
			exp: Date.now() + 60 * 60 * 1000,
		});
		const cookie = `dm_session=${sessionValue}`;

		const verifier = 'test-verifier-for-pkce-0123456789-abcdefghij';
		const digest = await crypto.subtle.digest('SHA-256', encoder.encode(verifier));
		const challenge = btoa(String.fromCharCode(...new Uint8Array(digest)))
			.replaceAll('+', '-')
			.replaceAll('/', '_')
			.replaceAll('=', '');

		const authorizeUrl = `/oauth/authorize?${new URLSearchParams({
			response_type: 'code',
			client_id: 'mcp-client-1',
			redirect_uri: 'https://client.example/callback',
			scope: 'mcp',
			state: 'state-123',
			code_challenge: challenge,
			code_challenge_method: 'S256',
		})}`;
		const consent = await app.request(authorizeUrl, { headers: { cookie } }, env, executionCtx);
		expect(consent.status).toBe(200);
		const consentHtml = await consent.text();
		expect(consentHtml).toContain('承認して認可する');
		const csrf = /name="csrf_token" value="([^"]+)"/.exec(consentHtml)?.[1];
		expect(csrf).toBeTruthy();

		const approveBody = new URLSearchParams({
			csrf_token: csrf ?? '',
			response_type: 'code',
			client_id: 'mcp-client-1',
			redirect_uri: 'https://client.example/callback',
			scope: 'mcp',
			state: 'state-123',
			code_challenge: challenge,
			code_challenge_method: 'S256',
		});
		const approved = await app.request(
			'/oauth/authorize',
			{ method: 'POST', headers: { cookie, 'content-type': 'application/x-www-form-urlencoded' }, body: approveBody.toString() },
			env,
			executionCtx,
		);
		expect(approved.status).toBe(302);
		const location = new URL(approved.headers.get('location') ?? '');
		expect(location.origin + location.pathname).toBe('https://client.example/callback');
		expect(location.searchParams.get('state')).toBe('state-123');
		const code = location.searchParams.get('code');
		expect(code).toBeTruthy();

		const tokenResponse = await app.request(
			'/oauth/token',
			{
				method: 'POST',
				headers: { 'content-type': 'application/x-www-form-urlencoded' },
				body: new URLSearchParams({
					grant_type: 'authorization_code',
					code: code ?? '',
					client_id: 'mcp-client-1',
					redirect_uri: 'https://client.example/callback',
					code_verifier: verifier,
				}).toString(),
			},
			env,
			executionCtx,
		);
		expect(tokenResponse.status).toBe(200);
		const tokens = (await tokenResponse.json()) as { access_token: string; refresh_token: string };

		const listBody = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' });
		const listed = await app.request(
			'/mcp',
			{ method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${tokens.access_token}` }, body: listBody },
			env,
			executionCtx,
		);
		expect(listed.status).toBe(200);
		const listedJson = (await listed.json()) as { result: { tools: { name: string }[] } };
		expect(listedJson.result.tools.map((tool) => tool.name)).toContain('graderole_check');
		expect(listedJson.result.tools.map((tool) => tool.name)).not.toContain('member_reset_execute');

		const refreshed = await app.request(
			'/oauth/token',
			{
				method: 'POST',
				headers: { 'content-type': 'application/x-www-form-urlencoded' },
				body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: tokens.refresh_token }).toString(),
			},
			env,
			executionCtx,
		);
		expect(refreshed.status).toBe(200);
		const refreshedTokens = (await refreshed.json()) as { access_token: string };
		const relisted = await app.request(
			'/mcp',
			{
				method: 'POST',
				headers: { 'content-type': 'application/json', authorization: `Bearer ${refreshedTokens.access_token}` },
				body: listBody,
			},
			env,
			executionCtx,
		);
		expect(relisted.status).toBe(200);
	});

	it('GET /api/actions はカタログを返し、未認証は 401', async () => {
		const { env } = tokenEnv();

		const unauthenticated = await app.request('/api/actions', {}, env, executionCtx);
		expect(unauthenticated.status).toBe(401);

		const response = await app.request('/api/actions', { headers: { authorization: 'Bearer secret' } }, env, executionCtx);
		expect(response.status).toBe(200);
		const json = (await response.json()) as { actions: { id: string; guidance: string | null }[] };
		const check = json.actions.find((action) => action.id === 'gradeRole.check');
		expect(check?.guidance).toContain('自動同期でも再同期しない');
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

		const response = await app.request(`/api/roles`, { headers: { authorization: 'Bearer secret' } }, env, executionCtx);
		expect(response.status).toBe(200);
		await expect(response.json()).resolves.toEqual({
			roles: [
				{ id: 'r3', name: '運営', color: 5_797_746, position: 5 },
				{ id: 'r1', name: '学部1年', color: 0, position: 1 },
			],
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

		const response = await app.request(`/api/roles`, { headers: { authorization: 'Bearer secret' } }, env, executionCtx);
		expect(response.status).toBe(502);
		await expect(response.json()).resolves.toEqual({ error: 'failed to fetch guild roles' });
	});

	it('GET /api/roles は未認証なら 401', async () => {
		const response = await app.request(`/api/roles`, undefined, {} as Env, executionCtx);
		expect(response.status).toBe(401);
	});

	it('POST /api/members/sync は全員を同期する', async () => {
		const { env, syncMembers, roleQueueStatus } = tokenEnv([{ discordId: '111111111111111111' }, { discordId: '222222222222222222' }]);
		const response = await app.request(
			`/api/members/sync`,
			{ method: 'POST', headers: { authorization: 'Bearer secret' } },
			env,
			executionCtx,
		);
		expect(response.status).toBe(200);
		await expect(response.json()).resolves.toEqual({ checked: 2, left: 0, reactivated: 0, enqueued: 2, status: queue });
		expect(syncMembers).toHaveBeenCalledWith(undefined, 'manual');
		expect(roleQueueStatus).toHaveBeenCalledTimes(1);
	});
});
