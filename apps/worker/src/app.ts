import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { actionErrorStatus, api, apiGuilds } from './api/router';
import { applyApi } from './api/apply';
import { assistantApi } from './assistant/router';
import { getGuildAssistant } from './assistant/client';
import { readCookie } from './auth/session';
import { getGuildAgent, isGuildId } from './agent/client';
import { interactions } from './routes/interactions';
import { SESSION_COOKIE, auth } from './routes/auth';
import { verifySession } from './auth/session';
import { DiscordRest } from './discord/rest';
import { resolvePendingForApi, dispatchActionForApi } from './interactions/dispatch';
import { logError } from './errors';
import type { RunAction } from './api/router';
import type { AskAssistant } from './assistant/protocol';
import type { GuildAgentApi } from './agent/api';
import type { Actor } from './actions/types';
import type { SessionPayload } from './auth/session';

export const app = new Hono<{
	Bindings: Env;
	Variables: {
		ledger: GuildAgentApi;
		actor: Actor;
		session: SessionPayload | null;
		origin: string;
		rest: DiscordRest;
		guildId: string;
		runAction: RunAction;
		askAssistant: AskAssistant;
	};
}>();

app.onError((error, c) => {
	if (error instanceof HTTPException) return error.getResponse();
	logError('unhandled request error', error, { path: c.req.path });
	if (c.req.path.startsWith('/api')) return c.json({ error: '処理に失敗した。' }, 500);
	return c.text('Internal Server Error', 500);
});

app.get('/health', (c) => c.json({ ok: true }));
app.route('/discord/interactions', interactions);
app.route('/auth', auth);

/**
 * /api は dashboard 用。
 *
 * 認証は2通り:
 * - Discord OAuth のセッション Cookie（人が使う）
 * - 共有トークン Bearer（スクリプト・CI 用。DASHBOARD_TOKEN が未設定なら不可）
 *
 * どちらも無ければ 401。素通しはしない。ギルドを指定する API は `/api/g/:guildId` の下にあり、
 * そのギルドを管理できるかを別のミドルウェアで見る。
 */
app.use('/api/*', async (c, next) => {
	const secret = (c.env as unknown as { SESSION_SECRET?: string }).SESSION_SECRET;
	const sessionCookie = c.req.header('cookie') ?? '';
	const session = secret ? await verifySession(secret, readCookie(sessionCookie, SESSION_COOKIE) ?? '') : null;
	const token = c.env.DASHBOARD_TOKEN;
	const authorized = token !== undefined && c.req.header('authorization') === `Bearer ${token}`;
	// 入部フォームは未ログインでも「ログインしてくれ」を返せるようにする（POST は自分で 401 にする）。
	const isApply = c.req.path === '/api/apply' || c.req.path.startsWith('/api/apply/');

	if (!session && !authorized && !isApply) {
		return c.json({ error: 'unauthorized', login: '/auth/login' }, 401);
	}
	c.set('session', session);
	c.set('origin', new URL(c.req.url).origin);
	c.set('rest', new DiscordRest({ token: c.env.DISCORD_BOT_TOKEN }));
	if (isApply) {
		// 入部フォームはギルドを選ばない経路なので、従来どおり既定のギルドの台帳を使う。
		c.set('guildId', c.env.DISCORD_GUILD_ID);
		c.set('ledger', getGuildAgent(c.env, c.env.DISCORD_GUILD_ID));
	}
	await next();
});

/**
 * ギルドを指定する API。URL の guildId がそのまま台帳のキーになる。
 *
 * 共有トークンはどのギルドにも届く。セッションはログイン時に管理権限を確認したギルドだけ。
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
	c.set('ledger', getGuildAgent(c.env, guildId));
	const actor = session ? { id: session.userId, name: session.name, isAdmin: true } : { id: 'token', name: 'token', isAdmin: true };
	c.set('actor', actor);
	c.set('runAction', (actionId, input) =>
		dispatchActionForApi(
			{
				env: c.env,
				guildId,
				origin: new URL(c.req.url).origin,
				actor,
				ledger: c.get('ledger'),
				rest: c.get('rest'),
			},
			actionId,
			input,
		),
	);
	await next();
});

app.use('/api/g/:guildId/assistant', async (c, next) => {
	const guildId = c.get('guildId');
	const actor = c.get('actor');
	c.set('askAssistant', (message) => getGuildAssistant(c.env, guildId).ask({ guildId, message, actor }));
	await next();
});

// 入部フォーム（dashboard の別ページ）。SPA フォールバックだと dashboard が返るので先に受ける。
app.get('/apply', (c) => c.env.ASSETS.fetch(new Request(new URL('/apply.html', c.req.url), { method: 'GET', headers: c.req.raw.headers })));

app.route('/api/apply', applyApi);

/**
 * 承認・却下は Dashboard から叩く（Discord に通知を出さない経路）。
 *
 * `ApiType` を Cloudflare の Env から切り離すため、書き込み系は router ではなくここに置く。
 */
for (const verb of ['approve', 'deny'] as const) {
	app.post(`/api/g/:guildId/pending/:id/${verb}`, async (c) => {
		const executionCtx = (() => {
			try {
				return c.executionCtx;
			} catch {
				return null;
			}
		})();
		const { ok, message, code } = await resolvePendingForApi(
			{
				env: c.env,
				guildId: c.get('guildId'),
				actor: c.get('actor'),
				ledger: c.get('ledger'),
				rest: c.get('rest'),
				...(executionCtx === null ? {} : { defer: (task: Promise<unknown>) => executionCtx.waitUntil(task) }),
			},
			verb,
			c.req.param('id'),
		);
		if (!ok) return c.json({ ok, message }, actionErrorStatus(code));
		return c.json({ ok, message });
	});
}

app.route('/api/g/:guildId', assistantApi);
app.route('/api/g/:guildId', api);
app.route('/api', apiGuilds);

// 未定義の /api は SPA フォールバックに落とさず JSON で 404 を返す
app.all('/api/*', (c) => c.json({ error: 'not found' }, 404));

// それ以外は dashboard の静的アセットへ。runWorkerFirst + notFoundHandling:
// single-page-application なので、ファイルが無ければ index.html が返る。
app.get('*', (c) => c.env.ASSETS.fetch(c.req.raw));
