import { Hono } from 'hono';
import { api } from './api/router';
import { getGuildAgent } from './agent/client';
import { interactions } from './routes/interactions';
import type { GuildAgentApi } from './agent/api';

export const app = new Hono<{ Bindings: Env; Variables: { ledger: GuildAgentApi } }>();

app.get('/health', (c) => c.json({ ok: true }));
app.route('/discord/interactions', interactions);

/**
 * /api は dashboard 用。
 *
 * 今は共有トークン（DASHBOARD_TOKEN）で守るだけの仮置き。Discord OAuth のセッションに
 * 置き換えるまでの間、未設定なら 503 にして素通ししない。
 */
app.use('/api/*', async (c, next) => {
	const token = c.env.DASHBOARD_TOKEN;
	if (!token) {
		return c.json({ error: 'DASHBOARD_TOKEN is not configured' }, 503);
	}
	if (c.req.header('authorization') !== `Bearer ${token}`) {
		return c.json({ error: 'unauthorized' }, 401);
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
