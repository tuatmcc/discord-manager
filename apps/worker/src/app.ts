import { Hono } from 'hono';
import { api } from './api/router';
import { readCookie } from './auth/session';
import { getGuildAgent } from './agent/client';
import { interactions } from './routes/interactions';
import { SESSION_COOKIE, auth } from './routes/auth';
import { verifySession } from './auth/session';
import type { GuildAgentApi } from './agent/api';

export const app = new Hono<{ Bindings: Env; Variables: { ledger: GuildAgentApi } }>();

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
 * どちらも無ければ 401。素通しはしない。
 */
app.use('/api/*', async (c, next) => {
	const secret = (c.env as unknown as { SESSION_SECRET?: string }).SESSION_SECRET;
	const sessionCookie = c.req.header('cookie') ?? '';
	const session = secret ? await verifySession(secret, readCookie(sessionCookie, SESSION_COOKIE) ?? '') : null;

	if (!session) {
		const token = c.env.DASHBOARD_TOKEN;
		const authorized = token !== undefined && c.req.header('authorization') === `Bearer ${token}`;
		if (!authorized) {
			return c.json({ error: 'unauthorized', login: '/auth/login' }, 401);
		}
	}
	c.set('ledger', getGuildAgent(c.env, c.env.DISCORD_GUILD_ID));
	await next();
});

app.route('/api', api);

// 未定義の /api は SPA フォールバックに落とさず JSON で 404 を返す
app.all('/api/*', (c) => c.json({ error: 'not found' }, 404));

// それ以外は dashboard の静的アセットへ。runWorkerFirst + notFoundHandling:
// single-page-application なので、ファイルが無ければ index.html が返る。
app.get('*', (c) => c.env.ASSETS.fetch(c.req.raw));
