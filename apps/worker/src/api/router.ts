import { Hono, type Context } from 'hono';
import { validator } from 'hono/validator';
import type { GuildStoreApi } from '../guild-store/contract';
import type { PromotionCampaign } from '../domain/types';
import type { RoleJobView } from '../domain/role-job';
import { isKnownGrade } from '../domain/grade';
import { maskProfile } from '../domain/privacy';
import { assignableRoles } from '../discord/roles';
import { approvalChannels } from '../discord/channels';
import { logError } from '../discord/errors';
import { notifyPendingApproval } from '../discord/pending-notification';
import type { DiscordRest } from '../discord/rest';
import type { ActionErrorCode } from '../actions/error';
import { ASSISTANT_MAX_MESSAGE_LENGTH, type AskAssistant } from '../assistant/protocol';

export type { ApplyApiType } from './apply';

const SNOWFLAKE_PATTERN = /^\d{17,20}$/;

export type RunAction = (
	actionId: string,
	input: Record<string, unknown>,
) => Promise<{ ok: boolean; message: string; pendingId: string | null; code: ActionErrorCode | null }>;

export type ResolvePending = (
	verb: 'approve' | 'deny',
	id: string,
) => Promise<{ ok: boolean; message: string; code: ActionErrorCode | null }>;

type GuildApiEnv = {
	Variables: {
		guildStore: GuildStoreApi;
		rest: DiscordRest;
		guildId: string;
		runAction: RunAction;
		askAssistant: AskAssistant;
		resolvePending: ResolvePending;
	};
};

export function actionErrorStatus(code: ActionErrorCode | null): 400 | 403 | 409 | 500 | 502 {
	switch (code) {
		case 'conflict':
			return 409;
		case 'forbidden':
			return 403;
		case 'invalid':
			return 400;
		case 'unavailable':
			return 502;
		default:
			return 500;
	}
}

function parseGrade(value: string): number | null {
	if (!/^\d+$/.test(value)) return null;
	const grade = Number(value);
	return isKnownGrade(grade) ? grade : null;
}

function parseRemovableGrade(value: string): number | null {
	if (!/^\d+$/.test(value)) return null;
	const grade = Number(value);
	return Number.isInteger(grade) && grade >= 1 && grade <= 99 ? grade : null;
}

function parseFiscalYear(value: string): number | null {
	if (!/^\d+$/.test(value)) return null;
	const fiscalYear = Number(value);
	return Number.isInteger(fiscalYear) && fiscalYear >= 2000 && fiscalYear <= 2100 ? fiscalYear : null;
}

function promotionCampaignView(campaign: PromotionCampaign) {
	return {
		fiscalYear: campaign.fiscalYear,
		startedAt: campaign.startedAt,
		deadlineAt: campaign.deadlineAt,
		closedAt: campaign.closedAt,
	};
}

function pendingDecision(verb: 'approve' | 'deny') {
	return async (c: Context<GuildApiEnv, `/pending/:id/${typeof verb}`>) => {
		const { ok, message, code } = await c.get('resolvePending')(verb, c.req.param('id'));
		if (!ok) return c.json({ ok, message }, actionErrorStatus(code));
		return c.json({ ok, message });
	};
}

export const api = new Hono<GuildApiEnv>()
	.get('/settings', async (c) => {
		return c.json({ settings: await c.get('guildStore').getSettings() });
	})
	.get('/roles', async (c) => {
		try {
			const guildId = c.get('guildId');
			const [roles, bot, settings] = await Promise.all([
				c.get('rest').getGuildRoles(guildId),
				c.get('rest').getCurrentUserGuildMember(guildId),
				c.get('guildStore').getSettings(),
			]);
			const existingRoleIds = new Set(roles.map((role) => role.id));
			const missingGradeRoles = Object.entries(settings.gradeRoleIds)
				.map(([grade, roleId]) => ({ grade: Number(grade), roleId }))
				.filter(({ roleId }) => !existingRoleIds.has(roleId));
			return c.json({ roles: assignableRoles(roles, guildId, bot.roles), missingGradeRoles });
		} catch (error) {
			logError('api: failed to fetch guild roles', error, { guildId: c.get('guildId') });
			return c.json({ error: 'failed to fetch guild roles' }, 502);
		}
	})
	.get('/channels', async (c) => {
		try {
			const channels = await c.get('rest').getGuildChannels(c.get('guildId'));
			return c.json({ channels: approvalChannels(channels) });
		} catch (error) {
			logError('api: failed to fetch guild channels', error, { guildId: c.get('guildId') });
			return c.json({ error: 'failed to fetch guild channels' }, 502);
		}
	})
	.put(
		'/settings/grade-roles/:grade',
		validator('json', (value, c) => {
			const roleId = typeof value === 'object' && value !== null ? (value as { roleId?: unknown }).roleId : undefined;
			if (typeof roleId !== 'string' || !SNOWFLAKE_PATTERN.test(roleId)) {
				return c.json({ error: 'roleId must be a 17-20 digit string' }, 400);
			}
			return { roleId };
		}),
		async (c) => {
			const grade = parseGrade(c.req.param('grade'));
			if (grade === null) return c.json({ error: 'grade must be one of 1-6 or 10' }, 400);
			const { roleId } = c.req.valid('json');

			const { ok, message, code } = await c.get('runAction')('member.roles.set', { grade, roleId });
			if (!ok) return c.json({ error: message }, actionErrorStatus(code));

			return c.json({ settings: await c.get('guildStore').getSettings() });
		},
	)
	.delete('/settings/grade-roles/:grade', async (c) => {
		const grade = parseRemovableGrade(c.req.param('grade'));
		if (grade === null) return c.json({ error: 'grade must be an integer between 1 and 99' }, 400);

		const { ok, message, code } = await c.get('runAction')('member.roles.clear', { grade });
		if (!ok) return c.json({ error: message }, actionErrorStatus(code));
		return c.json({ settings: await c.get('guildStore').getSettings() });
	})
	.put(
		'/settings/approval-channel',
		validator('json', (value, c) => {
			const channelId = typeof value === 'object' && value !== null ? (value as { channelId?: unknown }).channelId : undefined;
			if (typeof channelId !== 'string' || !SNOWFLAKE_PATTERN.test(channelId)) {
				return c.json({ error: 'channelId must be a 17-20 digit string' }, 400);
			}
			return { channelId };
		}),
		async (c) => {
			const { channelId } = c.req.valid('json');
			const { ok, message, code } = await c.get('runAction')('pending.channel.set', { channelId });
			if (!ok) return c.json({ error: message }, actionErrorStatus(code));
			return c.json({ settings: await c.get('guildStore').getSettings() });
		},
	)
	.delete('/settings/approval-channel', async (c) => {
		const { ok, message, code } = await c.get('runAction')('pending.channel.clear', {});
		if (!ok) return c.json({ error: message }, actionErrorStatus(code));
		return c.json({ settings: await c.get('guildStore').getSettings() });
	})
	.get('/pending', async (c) => {
		const rows = await c.get('guildStore').listPending('open');
		const pending = rows.map((row) => ({
			id: row.id,
			actionId: row.actionId,
			fields: row.fields.map(({ label, value, emphasis }) => ({ label, value, emphasis })),
			summary: row.summary,
			requestedBy: row.requestedBy,
			requestedAt: row.requestedAt,
			expiresAt: row.expiresAt,
			state: row.state,
			resolvedBy: row.resolvedBy,
			resolvedAt: row.resolvedAt,
		}));
		return c.json({ pending });
	})
	.post('/pending/:id/approve', pendingDecision('approve'))
	.post('/pending/:id/deny', pendingDecision('deny'))
	.post('/pending/:id/notify', async (c) => {
		const store = c.get('guildStore');
		const pending = await store.getPending(c.req.param('id'));
		if (!pending) return c.json({ error: '対象の申請が見つかりません。' }, 404);
		if (pending.state !== 'open') return c.json({ error: '承認待ちの申請ではありません。' }, 409);

		const channelId = (await store.getSettings()).approvalChannelId;
		if (channelId === null) {
			return c.json({ error: '承認依頼の通知先が設定されていません。設定タブでチャンネルを選んでください。' }, 400);
		}
		try {
			await notifyPendingApproval({ channelId, rest: c.get('rest'), pending });
		} catch (error) {
			logError('api: failed to notify pending approval', error, { pendingId: pending.id });
			return c.json({ error: 'Discord に送信できませんでした。bot がそのチャンネルに送信できるか確認してください。' }, 502);
		}
		return c.json({ ok: true, message: '承認依頼を送り直しました。' });
	})
	.post(
		'/assistant',
		validator('json', (value, c) => {
			const message = typeof value === 'object' && value !== null ? (value as { message?: unknown }).message : undefined;
			if (typeof message !== 'string') return c.json({ error: 'message must be a string' }, 400);
			if (message.trim().length === 0) return c.json({ error: 'message must not be empty' }, 400);
			if (message.length > ASSISTANT_MAX_MESSAGE_LENGTH) {
				return c.json({ error: `message must be at most ${ASSISTANT_MAX_MESSAGE_LENGTH} characters` }, 400);
			}
			return { message };
		}),
		async (c) => {
			const result = await c.get('askAssistant')(c.req.valid('json').message);
			if ('busy' in result) return c.json({ error: 'busy' }, 409);
			return c.json(result);
		},
	)
	.get('/role-queue', async (c) => {
		const guildStore = c.get('guildStore');
		const [queue, failed, recent] = await Promise.all([
			guildStore.roleQueueStatus(),
			guildStore.listRoleJobs({ states: ['failed'], limit: 10 }),
			guildStore.listRoleJobs({ limit: 20 }),
		]);
		const jobs: RoleJobView[] = [];
		const seen = new Set<string>();
		for (const job of [...failed, ...recent]) {
			if (jobs.length >= 20) break;
			if (seen.has(job.id)) continue;
			seen.add(job.id);
			jobs.push(job);
		}
		return c.json({ queue, jobs });
	})
	.get('/members', async (c) => {
		const status = c.req.query('status');
		const gradeRaw = c.req.query('grade');
		const grade = gradeRaw === undefined ? undefined : Number(gradeRaw);
		if (grade !== undefined && Number.isNaN(grade)) {
			return c.json({ error: 'grade must be a number' }, 400);
		}
		const members = await c.get('guildStore').listDashboardMembers({ status, grade });
		c.header('Cache-Control', 'private, no-store');
		return c.json({ members });
	})
	.post('/members/sync', async (c) => {
		try {
			return c.json(await c.get('guildStore').reconcileMembership());
		} catch (error) {
			logError('api: failed to reconcile membership', error, { guildId: c.get('guildId') });
			return c.json({ error: 'Discord との同期に失敗しました。時間をおいてもう一度試してください。' }, 502);
		}
	})
	.post('/members/:discordId/sync-roles', async (c) => {
		const guildStore = c.get('guildStore');
		const result = await guildStore.syncMemberRoles(c.req.param('discordId'));
		return c.json({ queued: result.queued, status: await guildStore.roleQueueStatus() });
	})
	.put(
		'/members/:discordId/grade',
		validator('json', (value, c) => {
			const grade = typeof value === 'object' && value !== null ? (value as { grade?: unknown }).grade : undefined;
			if (grade === null) return { grade: null };
			if (typeof grade !== 'number' || !isKnownGrade(grade)) {
				return c.json({ error: 'grade must be one of 1-6, 10, or null' }, 400);
			}
			return { grade };
		}),
		async (c) => {
			const discordId = c.req.param('discordId');
			if (!SNOWFLAKE_PATTERN.test(discordId)) return c.json({ error: 'discordId must be a 17-20 digit string' }, 400);
			const { grade } = c.req.valid('json');

			const { ok, message, code } = await c.get('runAction')('member.grade', {
				user: discordId,
				...(grade === null ? {} : { grade }),
			});
			if (!ok) return c.json({ error: message }, actionErrorStatus(code));
			return c.json({ member: await c.get('guildStore').getMember(discordId), message });
		},
	)
	.post('/members/:discordId/reset', async (c) => {
		const discordId = c.req.param('discordId');
		if (!SNOWFLAKE_PATTERN.test(discordId)) return c.json({ error: 'discordId must be a 17-20 digit string' }, 400);

		const { ok, message, pendingId, code } = await c.get('runAction')('member.reset', { user: discordId });
		if (!ok) return c.json({ error: message }, actionErrorStatus(code));
		return c.json({ message, pendingId });
	})
	.post('/sync-roles', async (c) => {
		const guildStore = c.get('guildStore');
		const { enqueued, clearedRoles } = await guildStore.enqueueRoleResync();
		return c.json({ enqueued, clearedRoles, status: await guildStore.roleQueueStatus() });
	})
	.get('/members/:discordId', async (c) => {
		const detail = await c.get('guildStore').getMemberDetail(c.req.param('discordId'));
		if (!detail) return c.json({ error: 'not found' }, 404);
		return c.json({
			member: detail.member,
			profile: maskProfile(detail.profile),
			history: detail.history,
		});
	})
	.get('/years/:fiscalYear', async (c) => {
		const fiscalYear = Number(c.req.param('fiscalYear'));
		if (!Number.isInteger(fiscalYear)) return c.json({ error: 'fiscalYear must be an integer' }, 400);
		const records = await c.get('guildStore').listYearRecords(fiscalYear);
		return c.json({ fiscalYear, records });
	})
	.get('/years/:fiscalYear/rollover', async (c) => {
		const fiscalYear = parseFiscalYear(c.req.param('fiscalYear'));
		if (fiscalYear === null) return c.json({ error: 'fiscalYear must be an integer between 2000 and 2100' }, 400);
		const store = c.get('guildStore');
		const [open, campaign] = await Promise.all([store.getOpenPromotionCampaign(), store.getPromotionCampaign(fiscalYear)]);
		return c.json({
			open: open === null ? null : promotionCampaignView(open),
			campaign: campaign === null ? null : promotionCampaignView(campaign),
		});
	})
	.post('/years/:fiscalYear/snapshot', async (c) => {
		const fiscalYear = parseFiscalYear(c.req.param('fiscalYear'));
		if (fiscalYear === null) return c.json({ error: 'fiscalYear must be an integer between 2000 and 2100' }, 400);

		const { ok, message, code } = await c.get('runAction')('year.snapshot', { fiscal_year: fiscalYear });
		if (!ok) return c.json({ error: message }, actionErrorStatus(code));
		return c.json({ message });
	})
	.post('/years/:fiscalYear/rollover', async (c) => {
		const fiscalYear = parseFiscalYear(c.req.param('fiscalYear'));
		if (fiscalYear === null) return c.json({ error: 'fiscalYear must be an integer between 2000 and 2100' }, 400);

		const { ok, message, pendingId, code } = await c.get('runAction')('year.rollover', { fiscal_year: fiscalYear });
		if (!ok) return c.json({ error: message }, actionErrorStatus(code));
		return c.json({ message, pendingId });
	});

export type ApiType = typeof api;

/**
 * ギルドをまだ選んでいない画面向けの API。
 *
 * bot が見えているギルドを、セッションが管理できるギルドだけに絞って返す。
 * 共有トークン（session が null）は全部見える。
 */
export const apiGuilds = new Hono<{
	Variables: { session: { managedGuildIds?: string[] } | null; rest: DiscordRest };
}>().get('/guilds', async (c) => {
	let guilds: { id: string; name: string; icon: string | null }[];
	try {
		guilds = await c.get('rest').getCurrentUserGuilds();
	} catch (error) {
		logError('api: failed to fetch guilds', error);
		return c.json({ error: 'failed to fetch guilds' }, 502);
	}

	const session = c.get('session');
	const managed = session === null ? null : new Set(session.managedGuildIds ?? []);
	const visible = guilds.filter((guild) => managed === null || managed.has(guild.id)).sort((a, b) => a.name.localeCompare(b.name, 'ja'));
	return c.json({ guilds: visible });
});

export type GuildsApiType = typeof apiGuilds;
