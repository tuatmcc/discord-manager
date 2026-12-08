import { Hono } from 'hono';
import type { GuildAgentApi } from '../agent/api';
import { maskProfile } from '../agent/privacy';

/**
 * ダッシュボード向けの JSON API。
 *
 * 台帳は `ledger` 変数で受け取る（app.ts のミドルウェアが入れる）。こうしておくと
 * このファイルが Cloudflare 固有の型に依存せず、dashboard 側が `hc<ApiType>` で
 * 型だけを import できる。
 *
 * 個人情報はここでは返さない（`/members/:id` はマスク済みの値だけ）。
 */
export const api = new Hono<{ Variables: { ledger: GuildAgentApi } }>()
	.get('/summary', async (c) => {
		const [counts, pending] = await Promise.all([c.get('ledger').countByGrade(), c.get('ledger').listPending('open')]);
		return c.json({ counts, pending: pending.length });
	})
	.get('/settings', async (c) => {
		return c.json({ settings: await c.get('ledger').getSettings() });
	})
	.get('/pending', async (c) => {
		// 承認 UI（dashboard）。個人情報は summary に入れない方針なので、そのまま返す。
		const pending = await c.get('ledger').listPending('open');
		return c.json({ pending });
	})
	.get('/role-queue', async (c) => {
		return c.json({ queue: await c.get('ledger').roleQueueStatus() });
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
		const detail = await c.get('ledger').getMemberDetail(c.req.param('discordId'));
		if (!detail) return c.json({ error: 'not found' }, 404);
		return c.json({
			member: detail.member,
			// 値はマスクする。項目名と有無だけ返す。
			profile: maskProfile(detail.profile),
			history: detail.history,
		});
	})
	.get('/years/:fiscalYear', async (c) => {
		const fiscalYear = Number(c.req.param('fiscalYear'));
		if (!Number.isInteger(fiscalYear)) return c.json({ error: 'fiscalYear must be an integer' }, 400);
		const records = await c.get('ledger').listYearRecords(fiscalYear);
		return c.json({ fiscalYear, records });
	});

export type ApiType = typeof api;
