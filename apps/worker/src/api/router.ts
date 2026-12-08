import { Hono } from 'hono';
import type { GuildAgentApi } from '../agent/api';

/**
 * ダッシュボード向けの JSON API。
 *
 * 台帳は `ledger` 変数で受け取る（app.ts のミドルウェアが入れる）。こうしておくと
 * このファイルが Cloudflare 固有の型に依存せず、dashboard 側が `hc<ApiType>` で
 * 型だけを import できる。
 */
export const api = new Hono<{ Variables: { ledger: GuildAgentApi } }>()
	.get('/summary', async (c) => {
		const [counts, pending] = await Promise.all([c.get('ledger').countByGrade(), c.get('ledger').listPending('open')]);
		return c.json({ counts, pending: pending.length });
	})
	.get('/members', async (c) => {
		const status = c.req.query('status');
		const gradeRaw = c.req.query('grade');
		const grade = gradeRaw === undefined ? undefined : Number(gradeRaw);
		if (grade !== undefined && Number.isNaN(grade)) {
			return c.json({ error: 'grade must be a number' }, 400);
		}
		const members = await c.get('ledger').listMembers({ status, grade });
		return c.json({ members });
	})
	.get('/members/:discordId', async (c) => {
		const member = await c.get('ledger').getMember(c.req.param('discordId'));
		if (!member) return c.json({ error: 'not found' }, 404);
		return c.json({ member });
	})
	.get('/pending', async (c) => {
		const pending = await c.get('ledger').listPending('open');
		return c.json({ pending });
	})
	.get('/audit', async (c) => {
		const limitRaw = c.req.query('limit');
		const limit = limitRaw === undefined ? 20 : Number(limitRaw);
		if (Number.isNaN(limit)) return c.json({ error: 'limit must be a number' }, 400);
		const entries = await c.get('ledger').listAudit(limit);
		return c.json({ entries });
	});

export type ApiType = typeof api;
