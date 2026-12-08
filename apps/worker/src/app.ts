import { Hono } from 'hono';
import { api } from './api/router';
import { readCookie } from './auth/session';
import { getGuildAgent } from './agent/client';
import { interactions } from './routes/interactions';
import { SESSION_COOKIE, auth } from './routes/auth';
import { verifySession } from './auth/session';
import { DiscordRest } from './discord/rest';
import { resolvePendingForApi } from './interactions/dispatch';
import type { GuildAgentApi } from './agent/api';
import type { Actor } from './actions/types';

export const app = new Hono<{ Bindings: Env; Variables: { ledger: GuildAgentApi; actor: Actor } }>();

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
	// セッションは「ギルドの管理者」にしか発行していないので、API からは管理者として扱う。
	// 共有トークンはスクリプト用なので、こちらは管理者権限を要求しない読み取り専用の想定。
	c.set('actor', session ? { id: session.userId, name: session.name, isAdmin: true } : { id: 'token', name: 'token', isAdmin: false });
	await next();
});

/**
 * 承認・却下は Dashboard から叩く（Discord に通知を出さない経路）。
 *
 * `ApiType` を Cloudflare の Env から切り離すため、書き込み系は router ではなくここに置く。
 */
for (const verb of ['approve', 'deny'] as const) {
	app.post(`/api/pending/:id/${verb}`, async (c) => {
		const result = await resolvePendingForApi(
			{
				env: c.env,
				guildId: c.env.DISCORD_GUILD_ID,
				actor: c.get('actor'),
				resolved: { kind: 'pending', verb, pendingId: c.req.param('id') },
				ledger: c.get('ledger'),
				rest: new DiscordRest({ token: c.env.DISCORD_BOT_TOKEN }),
			},
			verb,
			c.req.param('id'),
		);
		return c.json(result);
	});
}

app.route('/api', api);

// 未定義の /api は SPA フォールバックに落とさず JSON で 404 を返す
app.all('/api/*', (c) => c.json({ error: 'not found' }, 404));

// それ以外は dashboard の静的アセットへ。runWorkerFirst + notFoundHandling:
// single-page-application なので、ファイルが無ければ index.html が返る。
app.get('*', (c) => c.env.ASSETS.fetch(c.req.raw));
