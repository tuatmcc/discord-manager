import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { app } from '../app';
import { signSession } from '../auth/session';
import { DEPARTMENT_OPTIONS } from '../apply/form';
import { actionInputSignatureOf } from '../actions/registry';

const executionCtx = { waitUntil() {}, passThroughOnException() {} } as unknown as ExecutionContext;
const SECRET = 'test-secret';

const form = {
	full_name: '岡図 太郎',
	furigana: 'おかず たろう',
	gender: '男性',
	department: DEPARTMENT_OPTIONS[0]?.value ?? '',
	grade: '2',
	student_id: '1234567',
	email: 'okazu@st.go.tuat.ac.jp',
	emergency_phone: '090-1234-5678',
	insurance: '有',
	note: '',
	consent: true,
};

function member(overrides: Record<string, unknown> = {}) {
	return {
		discordId: 'u1',
		displayName: 'OKAZU',
		status: 'pending',
		grade: null,
		joinedAt: null,
		approvedAt: null,
		leftAt: null,
		consentAt: null,
		source: null,
		updatedAt: 1,
		...overrides,
	};
}

function env(
	overrides: {
		member?: unknown;
		profile?: Record<string, string>;
		pending?: unknown[];
		created?: unknown;
		approvalChannelId?: string | null;
		onResolve?: (id: string, state: string) => void;
		onAudit?: (entry: unknown) => void;
	} = {},
) {
	const pending = overrides.pending ?? [];
	const created = overrides.created ?? {
		created: true,
		pending: {
			id: 'pa_new',
			actionId: 'member.register.execute',
			input: { user: 'u1' },
			inputSignature: actionInputSignatureOf('member.register.execute'),
			fields: [{ label: '申請の種類', value: '入部申請' }],
			summary: '入部申請',
			requestedBy: 'u1',
			requestedAt: 1,
			expiresAt: 2,
			state: 'open',
			resolvedBy: null,
			resolvedAt: null,
		},
	};
	const agent = {
		getMember: async () => overrides.member ?? null,
		getMemberDetail: async () => (overrides.member ? { member: overrides.member, profile: overrides.profile ?? {}, history: [] } : null),
		listApplyPending: async () => pending,
		getPending: async (id: string) => pending.find((row) => (row as { id?: string }).id === id) ?? null,
		resolvePending: async (id: string, state: string) => {
			overrides.onResolve?.(id, state);
			return true;
		},
		createApplyPending: async () => created,
		getSettings: async () => ({
			fiscalStartMonth: 4,
			gradeRoleIds: {},
			approvalChannelId: overrides.approvalChannelId ?? null,
		}),
		recordAudit: async (entry: unknown) => overrides.onAudit?.(entry),
		recordPendingApprovalMessage: async () => {},
	};
	return {
		SESSION_SECRET: SECRET,
		DISCORD_GUILD_ID: 'g',
		DISCORD_BOT_TOKEN: 'bot',
		STORE: { idFromName: (name: string) => name, get: () => agent },
	} as unknown as Env;
}

async function sessionCookie(overrides: { inGuild?: boolean | null } = {}) {
	const token = await signSession(SECRET, {
		userId: 'u1',
		name: 'OKAZU',
		username: 'okazu',
		avatar: null,
		inGuild: overrides.inGuild === undefined ? true : overrides.inGuild,
		canManage: true,
		exp: Date.now() + 60_000,
	});
	return `dm_session=${token}`;
}

async function csrf(cookie: string): Promise<string> {
	const response = await app.request('/api/apply', { headers: { cookie } }, env(), executionCtx);
	const body = (await response.json()) as { csrf: string };
	return body.csrf;
}

function stubDiscord(handler?: () => Response) {
	vi.stubGlobal(
		'fetch',
		vi.fn(
			async () =>
				handler?.() ?? new Response(JSON.stringify({ nick: 'OKAZU', user: { username: 'okazu', global_name: 'OKAZU' } }), { status: 200 }),
		),
	);
}

beforeEach(() => {
	stubDiscord();
});

afterEach(() => {
	vi.unstubAllGlobals();
});

function post(body: unknown, headers: Record<string, string>) {
	return app.request(
		'https://example.com/api/apply',
		{ method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) },
		env(),
		executionCtx,
	);
}

describe('GET /api/apply', () => {
	it('未ログインでも 200 を返す', async () => {
		const response = await app.request('/api/apply', undefined, env(), executionCtx);
		expect(response.status).toBe(200);
		const body = (await response.json()) as { authenticated: boolean; csrf: string | null; options: { grades: unknown[] } };
		expect(body.authenticated).toBe(false);
		expect(body.csrf).toBeNull();
		expect(body.options.grades).toHaveLength(7);
	});

	it('inGuild 未判定のセッションは needsReauth を立てる', async () => {
		const token = await signSession(SECRET, {
			userId: 'u1',
			name: 'OKAZU',
			username: 'okazu',
			avatar: null,
			inGuild: null,
			canManage: false,
			exp: Date.now() + 60_000,
		});
		const response = await app.request('/api/apply', { headers: { cookie: `dm_session=${token}` } }, env(), executionCtx);
		const body = (await response.json()) as { inGuild: boolean | null; needsReauth: boolean; authenticated: boolean };
		expect(body.authenticated).toBe(true);
		expect(body.inGuild).toBeNull();
		expect(body.needsReauth).toBe(true);
	});

	it('ログイン済みなら CSRF トークンと選択肢を返す', async () => {
		const response = await app.request('/api/apply', { headers: { cookie: await sessionCookie() } }, env(), executionCtx);
		const body = (await response.json()) as {
			authenticated: boolean;
			user: { id: string; username: string };
			inGuild: boolean;
			status: string;
			csrf: string;
		};
		expect(body.authenticated).toBe(true);
		expect(body.user).toEqual({ id: 'u1', username: 'okazu' });
		expect(body.inGuild).toBe(true);
		expect(body.status).toBe('none');
		expect(body.csrf).toMatch(/^[A-Za-z0-9_-]{20,}$/);
	});

	it('承認待ちがあれば pending を返す', async () => {
		const pending = [
			{
				id: 'pa_1',
				actionId: 'member.register.execute',
				input: { user: '111111111111111111', display_name: 'OKAZU' },
				inputSignature: actionInputSignatureOf('member.register.execute'),
				fields: [{ label: '申請の種類', value: '入部申請' }],
				summary: '入部申請: <@u1>',
				requestedBy: 'u1',
				requestedAt: 1,
				expiresAt: Date.now() + 60_000,
				state: 'open',
				resolvedBy: null,
				resolvedAt: null,
			},
		];
		const response = await app.request('/api/apply', { headers: { cookie: await sessionCookie() } }, env({ pending }), executionCtx);
		const body = (await response.json()) as { status: string; pending: { id: string } };
		expect(body.status).toBe('pending');
		expect(body.pending.id).toBe('pa_1');
	});

	it('実行できない承認待ちは期限切れにし、再申請できるようにする', async () => {
		const resolved: { id: string; state: string }[] = [];
		const audits: unknown[] = [];
		const pending = [
			{
				id: 'pa_stale',
				actionId: 'member.register.execute',
				input: { legacy: true },
				inputSignature: 'old-signature',
				fields: [{ label: '申請の種類', value: '入部申請' }],
				summary: '古い入部申請',
				requestedBy: 'u1',
				requestedAt: 1,
				expiresAt: Date.now() + 60_000,
				state: 'open',
				resolvedBy: null,
				resolvedAt: null,
			},
		];
		const response = await app.request(
			'/api/apply',
			{ headers: { cookie: await sessionCookie() } },
			env({
				pending,
				onResolve: (id, state) => resolved.push({ id, state }),
				onAudit: (entry) => audits.push(entry),
			}),
			executionCtx,
		);

		const body = (await response.json()) as { status: string; pending: unknown };
		expect(body.status).toBe('expired');
		expect(body.pending).toBeNull();
		expect(resolved).toEqual([{ id: 'pa_stale', state: 'expired' }]);
		expect(audits).toEqual([
			{
				actorId: 'system',
				action: 'pending.expire',
				target: 'member.register.execute',
				detail: { pendingId: 'pa_stale', reason: 'unusable' },
			},
		]);
	});

	it('期限切れの承認待ちは expired として返す', async () => {
		const pending = [
			{
				id: 'pa_1',
				actionId: 'member.register.execute',
				input: { user: 'u1' },
				inputSignature: actionInputSignatureOf('member.register.execute'),
				fields: [{ label: '申請の種類', value: '入部申請' }],
				summary: '入部申請',
				requestedBy: 'u1',
				requestedAt: 1,
				expiresAt: Date.now() - 1,
				state: 'open',
				resolvedBy: null,
				resolvedAt: null,
			},
		];
		const response = await app.request('/api/apply', { headers: { cookie: await sessionCookie() } }, env({ pending }), executionCtx);
		const body = (await response.json()) as { status: string };
		expect(body.status).toBe('expired');
	});

	it('部員なら approved（登録済み）として既存の登録情報を返す', async () => {
		const profile = {
			full_name: '岡図 太郎',
			furigana: 'おかず たろう',
			gender: '男性',
			department: DEPARTMENT_OPTIONS[0]?.value ?? '',
			student_id: '1234567',
			email: 'okazu@st.go.tuat.ac.jp',
			emergency_phone: '090-1234-5678',
			insurance: '有',
		};
		const response = await app.request(
			'/api/apply',
			{ headers: { cookie: await sessionCookie() } },
			env({ member: member({ status: 'active', grade: 3 }), profile }),
			executionCtx,
		);
		const body = (await response.json()) as { status: string; member: { grade: number; profile: Record<string, string> } };
		expect(body.status).toBe('approved');
		expect(body.member.grade).toBe(3);
		expect(body.member.profile).toEqual(profile);
	});

	it('active でない部員には profile を返さない', async () => {
		const response = await app.request(
			'/api/apply',
			{ headers: { cookie: await sessionCookie() } },
			env({ member: member({ status: 'left', grade: 3 }), profile: { full_name: '岡図 太郎' } }),
			executionCtx,
		);
		const body = (await response.json()) as { status: string; member: { profile: Record<string, string> } };
		expect(body.status).toBe('none');
		expect(body.member.profile).toEqual({});
	});
});

describe('POST /api/apply', () => {
	it('未ログインは 401', async () => {
		const response = await post(form, {});
		expect(response.status).toBe(401);
	});

	it('CSRF トークンが無ければ 403', async () => {
		const response = await post(form, { cookie: await sessionCookie() });
		expect(response.status).toBe(403);
	});

	it('Origin が違えば 403', async () => {
		const cookie = await sessionCookie();
		const token = await csrf(cookie);
		const response = await app.request(
			'https://example.com/api/apply',
			{
				method: 'POST',
				headers: { 'content-type': 'application/json', cookie, 'x-csrf-token': token, origin: 'https://evil.test' },
				body: JSON.stringify(form),
			},
			env(),
			executionCtx,
		);
		expect(response.status).toBe(403);
	});

	it('参加を判定できていなければ 403 で連携し直しを促す', async () => {
		const token = await signSession(SECRET, {
			userId: 'u1',
			name: 'OKAZU',
			username: 'okazu',
			avatar: null,
			inGuild: null,
			canManage: false,
			exp: Date.now() + 60_000,
		});
		const cookie = `dm_session=${token}`;
		const csrfResponse = await app.request('/api/apply', { headers: { cookie } }, env(), executionCtx);
		const csrfBody = (await csrfResponse.json()) as { csrf: string };
		const response = await post(form, { cookie, 'x-csrf-token': csrfBody.csrf, origin: 'https://example.com' });
		expect(response.status).toBe(403);
		const body = (await response.json()) as { error: string; login: string };
		expect(body.error).toBe('reauth required');
		expect(body.login).toBe('/auth/login?next=/apply&reauth=1');
	});

	it('サーバー未参加は 403', async () => {
		const cookie = await sessionCookie({ inGuild: false });
		const token = await csrf(cookie);
		const response = await post(form, { cookie, 'x-csrf-token': token, origin: 'https://example.com' });
		expect(response.status).toBe(403);
	});

	it('入力が不正なら 400 で理由を返す', async () => {
		const cookie = await sessionCookie();
		const token = await csrf(cookie);
		const response = await post({ ...form, consent: false }, { cookie, 'x-csrf-token': token, origin: 'https://example.com' });
		expect(response.status).toBe(400);
		const body = (await response.json()) as { issues: { path: string }[] };
		expect(body.issues.some((issue) => issue.path === 'consent')).toBe(true);
	});

	it('表示名を Discord から引けないとき（404）は送らない', async () => {
		const cookie = await sessionCookie();
		const token = await csrf(cookie);
		stubDiscord(() => new Response('Unknown Member', { status: 404 }));
		const response = await post(form, { cookie, 'x-csrf-token': token, origin: 'https://example.com' });
		expect(response.status).toBe(403);
	});

	it('Discord が落ちているとき（500）は送らずに 502', async () => {
		const cookie = await sessionCookie();
		const token = await csrf(cookie);
		stubDiscord(() => new Response('boom', { status: 500 }));
		const response = await post(form, { cookie, 'x-csrf-token': token, origin: 'https://example.com' });
		expect(response.status).toBe(502);
	});

	it('送信できたら承認待ちを返す', async () => {
		const cookie = await sessionCookie();
		const token = await csrf(cookie);
		const response = await post(form, { cookie, 'x-csrf-token': token, origin: 'https://example.com' });
		expect(response.status).toBe(200);
		const body = (await response.json()) as { ok: boolean; status: string; pending: { id: string } };
		expect(body.ok).toBe(true);
		expect(body.status).toBe('pending');
		expect(body.pending.id).toBe('pa_new');
	});

	it('通知先が設定されていれば承認依頼をチャンネルへ送る', async () => {
		const cookie = await sessionCookie();
		const token = await csrf(cookie);
		const channelId = '123456789012345678';
		const sent: { url: string; body: string }[] = [];
		vi.stubGlobal(
			'fetch',
			vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
				const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
				if (url.endsWith(`/channels/${channelId}/messages`)) {
					sent.push({ url, body: typeof init?.body === 'string' ? init.body : '' });
					return new Response(JSON.stringify({ id: 'msg' }), { status: 200 });
				}
				return new Response(JSON.stringify({ nick: 'OKAZU', user: { username: 'okazu', global_name: 'OKAZU' } }), { status: 200 });
			}),
		);

		const response = await app.request(
			'https://example.com/api/apply',
			{
				method: 'POST',
				headers: { 'content-type': 'application/json', cookie, 'x-csrf-token': token, origin: 'https://example.com' },
				body: JSON.stringify(form),
			},
			env({ approvalChannelId: channelId }),
			executionCtx,
		);

		expect(response.status).toBe(200);
		expect(sent).toHaveLength(1);
		expect(sent[0]?.body).toContain('pending.approve:pa_new');
		expect(sent[0]?.body).toContain('pending.deny:pa_new');
	});

	it('すでに承認待ちなら 409', async () => {
		const cookie = await sessionCookie();
		const token = await csrf(cookie);
		const response = await app.request(
			'https://example.com/api/apply',
			{
				method: 'POST',
				headers: { 'content-type': 'application/json', cookie, 'x-csrf-token': token, origin: 'https://example.com' },
				body: JSON.stringify(form),
			},
			env({ created: { created: false, reason: 'member' } }),
			executionCtx,
		);
		expect(response.status).toBe(409);
		expect(((await response.json()) as { error: string }).error).toBe('already member');
	});
});
