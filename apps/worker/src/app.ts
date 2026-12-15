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

/**
 * 認証は Discord OAuth のセッション Cookie か、共有トークン Bearer（`DASHBOARD_TOKEN` が未設定なら不可）。
 * どちらも無ければ 401。ダッシュボードの操作は、ログイン時に管理権限を確認した利用者だけ。
 * MCP route も同じ認証・actor・dispatch を共有する（action 層を入口ごとに変えない）。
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
		c.set('actor', actor);
		c.set('runAction', (actionId, input) =>
			dispatchActionForApi(
				{
					origin: new URL(c.req.url).origin,
					actor,
					store: c.get('store'),
					rest: c.get('rest'),
				},
				actionId,
				input,
			),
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
					origin: new URL(c.req.url).origin,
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
	await next();
};

app.use('/api/*', authenticate);
app.use('/mcp', authenticate);
app.use('/mcp/*', authenticate);

app.get('/apply', (c) => c.env.ASSETS.fetch(new Request(new URL('/apply.html', c.req.url), { method: 'GET', headers: c.req.raw.headers })));

app.route('/api/apply', applyApi);
app.route('/api', api);
app.route('/mcp', mcp);

app.all('/api/*', (c) => c.json({ error: 'not found' }, 404));

// runWorkerFirst と notFoundHandling を設定しているため、SPA のルーティングではファイルが無ければ index.html が返る。
app.get('*', (c) => c.env.ASSETS.fetch(c.req.raw));
