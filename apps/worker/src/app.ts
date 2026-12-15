import { Hono, type MiddlewareHandler } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { api, type ResolvePending } from './api/router';
import { applyApi } from './api/apply';
import { readCookie } from './auth/session';
import { getStore } from './store/client';
import { interactions } from './routes/interactions';
import { SESSION_COOKIE, auth } from './routes/auth';
import { verifySession } from './auth/session';
import { discordRestFor, type DiscordRest } from './discord/rest';
import { resolvePendingForApi, dispatchActionForApi } from './api/actions';
import { mcp } from './mcp/route';
import { oauthServer } from './auth/oauth-server';
import { verifyAccessToken } from './auth/oauth-token';
import { logError } from './discord/errors';
import type { RunAction } from './api/router';
import type { StoreApi } from './store/contract';
import type { Actor } from './actions/types';
import type { SessionPayload } from './auth/session';

type AppEnv = {
	Bindings: Env;
	Variables: {
		store: StoreApi;
		actor: Actor;
		session: SessionPayload | null;
		sessionSecret: string | undefined;
		origin: string;
		rest: DiscordRest;
		runAction: RunAction;
		resolvePending: ResolvePending;
	};
};

export const app = new Hono<AppEnv>();

app.onError((error, c) => {
	if (error instanceof HTTPException) return error.getResponse();
	logError('unhandled request error', error, { path: c.req.path });
	if (c.req.path.startsWith('/api')) return c.json({ error: '処理に失敗しました。' }, 500);
	return c.text('Internal Server Error', 500);
});

app.get('/health', (c) => c.json({ ok: true }));
app.route('/discord/interactions', interactions);
app.route('/auth', auth);
app.route('/', oauthServer);

/** 認証済み actor に対する実行基盤（store/rest/dispatch）を入口共通で用意する。 */
function setupExecution(c: Parameters<MiddlewareHandler<AppEnv>>[0], actor: Actor): void {
	c.set('actor', actor);
	c.set('runAction', (actionId, input) =>
		dispatchActionForApi({ origin: c.get('origin'), actor, store: c.get('store'), rest: c.get('rest') }, actionId, input),
	);
	c.set('resolvePending', (verb, id) => {
		const executionCtx = (() => {
			try {
				return c.executionCtx;
			} catch {
				return null;
			}
		})();
		return resolvePendingForApi(
			{
				origin: c.get('origin'),
				actor,
				store: c.get('store'),
				rest: c.get('rest'),
				...(executionCtx === null ? {} : { defer: (task: Promise<unknown>) => executionCtx.waitUntil(task) }),
			},
			verb,
			id,
		);
	});
}

/**
 * ダッシュボード API の認証は Discord OAuth のセッション Cookie か、共有トークン Bearer（`DASHBOARD_TOKEN` が未設定なら不可）。
 * どちらも無ければ 401。ダッシュボードの操作は、ログイン時に管理権限を確認した利用者だけ。
 */
const authenticate: MiddlewareHandler<AppEnv> = async (c, next) => {
	const secret = (c.env as unknown as { SESSION_SECRET?: string }).SESSION_SECRET;
	const sessionCookie = c.req.header('cookie') ?? '';
	const session = secret ? await verifySession(secret, readCookie(sessionCookie, SESSION_COOKIE) ?? '') : null;
	const token = c.env.DASHBOARD_TOKEN;
	const authorized = token !== undefined && c.req.header('authorization') === `Bearer ${token}`;
	// 入部フォームは未ログインでも「ログインしてください」を返せるようにする（POST は自分で 401 にする）。
	const isApply = c.req.path === '/api/apply' || c.req.path.startsWith('/api/apply/');

	if (!session && !authorized && !isApply) {
		return c.json({ error: 'unauthorized', login: '/auth/login' }, 401);
	}

	const canUseDashboard = authorized || session?.canManage === true;
	if (!isApply && !canUseDashboard) {
		return c.json({ error: 'forbidden', login: '/auth/login' }, 403);
	}

	c.set('session', session);
	c.set('origin', new URL(c.req.url).origin);
	c.set('rest', discordRestFor(c.env));
	c.set('store', getStore(c.env));
	if (isApply) c.set('sessionSecret', secret);

	if (canUseDashboard) {
		const actor = session ? { id: session.userId, name: session.name, isAdmin: true } : { id: 'token', name: 'token', isAdmin: true };
		setupExecution(c, actor);
	}
	await next();
};

/**
 * MCP route の認証は OAuth アクセストークン専用（共有トークン Bearer は受けない）。
 * トークンは /oauth/authorize（Discord ログイン＋同意）→ /oauth/token で発行される。
 * 失敗時は MCP 仕様どおり WWW-Authenticate に resource metadata の場所を示す。
 */
const authenticateMcp: MiddlewareHandler<AppEnv> = async (c, next) => {
	const origin = new URL(c.req.url).origin;
	const secret = (c.env as unknown as { SESSION_SECRET?: string }).SESSION_SECRET;
	const authorization = c.req.header('authorization') ?? '';
	const presented = authorization.startsWith('Bearer ') ? authorization.slice('Bearer '.length) : '';
	const payload = secret && presented ? await verifyAccessToken(secret, presented, origin) : null;

	if (!payload) {
		c.header('WWW-Authenticate', `Bearer resource_metadata="${origin}/.well-known/oauth-protected-resource", scope="mcp"`);
		return c.json({ jsonrpc: '2.0', id: null, error: { code: -32001, message: 'unauthorized' } }, 401);
	}
	if (!payload.canManage) {
		return c.json({ jsonrpc: '2.0', id: null, error: { code: -32001, message: 'forbidden' } }, 403);
	}

	c.set('origin', origin);
	c.set('rest', discordRestFor(c.env));
	c.set('store', getStore(c.env));
	setupExecution(c, { id: payload.sub, name: payload.name, isAdmin: true });
	await next();
};

app.use('/api/*', authenticate);
app.use('/mcp', authenticateMcp);
app.use('/mcp/*', authenticateMcp);

app.get('/apply', (c) => c.env.ASSETS.fetch(new Request(new URL('/apply.html', c.req.url), { method: 'GET', headers: c.req.raw.headers })));

app.route('/api/apply', applyApi);
app.route('/api', api);
app.route('/mcp', mcp);

app.all('/api/*', (c) => c.json({ error: 'not found' }, 404));

// runWorkerFirst と notFoundHandling を設定しているため、SPA のルーティングではファイルが無ければ index.html が返る。
app.get('*', (c) => c.env.ASSETS.fetch(c.req.raw));
