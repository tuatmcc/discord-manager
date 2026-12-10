import { Hono } from 'hono';
import { api } from './api/router';
import { applyApi } from './api/apply';
import { readCookie } from './auth/session';
import { getGuildAgent } from './agent/client';
import { interactions } from './routes/interactions';
import { SESSION_COOKIE, auth } from './routes/auth';
import { verifySession } from './auth/session';
import { DiscordRest } from './discord/rest';
import { resolvePendingForApi } from './interactions/dispatch';
import type { GuildAgentApi } from './agent/api';
import type { Actor } from './actions/types';
import type { SessionPayload } from './auth/session';

export const app = new Hono<{
	Bindings: Env;
	Variables: { ledger: GuildAgentApi; actor: Actor; session: SessionPayload | null; origin: string; rest: DiscordRest; guildId: string };
}>();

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
	const token = c.env.DASHBOARD_TOKEN;
	const authorized = token !== undefined && c.req.header('authorization') === `Bearer ${token}`;
	// 入部フォームは未ログインでも「ログインしてくれ」を返せるようにする（POST は自分で 401 にする）。
	const isApply = c.req.path === '/api/apply' || c.req.path.startsWith('/api/apply/');

	if (!session && !authorized && !isApply) {
		return c.json({ error: 'unauthorized', login: '/auth/login' }, 401);
	}
	c.set('session', session);
	c.set('origin', new URL(c.req.url).origin);
	c.set('ledger', getGuildAgent(c.env, c.env.DISCORD_GUILD_ID));
	c.set('guildId', c.env.DISCORD_GUILD_ID);
	c.set('rest', new DiscordRest({ token: c.env.DISCORD_BOT_TOKEN }));
	// 管理者かどうかはセッションに載っている（ログイン時に確認したギルドの管理権限）。
	// 共有トークンはスクリプト用の合言葉なので、渡されたら管理者として扱う（漏れたら終わり）。
	c.set(
		'actor',
		session
			? { id: session.userId, name: session.name, isAdmin: session.canManage === true }
			: { id: 'token', name: 'token', isAdmin: true },
	);
	await next();
});

/**
 * 入部フォームはギルド参加者なら誰でも使える（管理権限は要らない）。
 * それ以外の /api はギルドの管理権限（サーバー管理 or 管理者）を持つ人だけ。
 */
app.use('/api/*', async (c, next) => {
	if (c.req.path === '/api/apply' || c.req.path.startsWith('/api/apply/')) return next();
	if (c.get('actor').isAdmin) return next();
	return c.json({ error: 'admin required', login: '/auth/login' }, 403);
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
