import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { api, apiGuilds, type ResolvePending } from './api/router';
import { applyApi } from './api/apply';
import { getGuildAssistant } from './assistant/client';
import { readCookie } from './auth/session';
import { getGuildStore, isGuildId } from './guild-store/client';
import { interactions } from './routes/interactions';
import { SESSION_COOKIE, auth } from './routes/auth';
import { verifySession } from './auth/session';
import { discordRestFor, type DiscordRest } from './discord/rest';
import { resolvePendingForApi, dispatchActionForApi } from './api/actions';
import { logError } from './discord/errors';
import type { RunAction } from './api/router';
import type { AskAssistant } from './assistant/protocol';
import type { GuildStoreApi } from './guild-store/contract';
import type { Actor } from './actions/types';
import type { SessionPayload } from './auth/session';

export const app = new Hono<{
	Bindings: Env;
	Variables: {
		guildStore: GuildStoreApi;
		actor: Actor;
		session: SessionPayload | null;
		sessionSecret: string | undefined;
		origin: string;
		rest: DiscordRest;
		guildId: string;
		runAction: RunAction;
		askAssistant: AskAssistant;
		resolvePending: ResolvePending;
	};
}>();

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
 * どちらも無ければ 401。ギルドを指定する API は `/api/g/:guildId` の下にある。
 */
app.use('/api/*', async (c, next) => {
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
	c.set('session', session);
	c.set('origin', new URL(c.req.url).origin);
	c.set('rest', discordRestFor(c.env));
	if (isApply) {
		c.set('sessionSecret', secret);
		c.set('guildId', c.env.DISCORD_GUILD_ID);
		c.set('guildStore', getGuildStore(c.env, c.env.DISCORD_GUILD_ID));
	}
	await next();
});

/**
 * ギルドを指定する API。共有トークンはどのギルドにも届く。セッションはログイン時に管理権限を確認したギルドだけ。
 */
app.use('/api/g/:guildId/*', async (c, next) => {
	const guildId = c.req.param('guildId');
	if (!isGuildId(guildId)) {
		return c.json({ error: 'invalid guild id' }, 400);
	}

	const session = c.get('session');
	const token = c.env.DASHBOARD_TOKEN;
	const authorized = token !== undefined && c.req.header('authorization') === `Bearer ${token}`;
	const managed = session !== null && (session.managedGuildIds ?? []).includes(guildId);
	if (!authorized && !managed) {
		return c.json({ error: 'guild not managed' }, 403);
	}

	c.set('guildId', guildId);
	c.set('guildStore', getGuildStore(c.env, guildId));
	const actor = session ? { id: session.userId, name: session.name, isAdmin: true } : { id: 'token', name: 'token', isAdmin: true };
	c.set('actor', actor);
	c.set('runAction', ((actionId: string, input: Record<string, unknown>) =>
		dispatchActionForApi(
			{
				guildId,
				origin: new URL(c.req.url).origin,
				actor,
				guildStore: c.get('guildStore'),
				rest: c.get('rest'),
			},
			actionId,
			input,
		)) as RunAction);
	c.set('askAssistant', (message) => getGuildAssistant(c.env, guildId, actor.id).ask(message));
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
				guildId,
				origin: new URL(c.req.url).origin,
				actor,
				guildStore: c.get('guildStore'),
				rest: c.get('rest'),
				...(executionCtx === null ? {} : { defer: (task: Promise<unknown>) => executionCtx.waitUntil(task) }),
			},
			verb,
			id,
		);
	});
	await next();
});

app.get('/apply', (c) => c.env.ASSETS.fetch(new Request(new URL('/apply.html', c.req.url), { method: 'GET', headers: c.req.raw.headers })));

app.route('/api/apply', applyApi);

app.route('/api/g/:guildId', api);
app.route('/api', apiGuilds);

app.all('/api/*', (c) => c.json({ error: 'not found' }, 404));

// runWorkerFirst と notFoundHandling を設定しているため、SPA のルーティングではファイルが無ければ index.html が返る。
app.get('*', (c) => c.env.ASSETS.fetch(c.req.raw));
