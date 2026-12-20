import { Hono, type Context } from 'hono';
import { validator } from 'hono/validator';
import type { StoreApi } from '../store/contract';
import type { MemberStatus, PromotionCampaign } from '../domain/types';
import type { RoleJobView } from '../domain/role-job';
import { isAssignableGrade, isStoredGrade } from '../domain/grade';
import { promotionPreview } from '../domain/promotion';
import { staleGradeRoles } from '../domain/role-sync';
import { assignableRoles } from '../discord/roles';
import { approvalChannels } from '../discord/channels';
import { logError } from '../discord/errors';
import { notifyPendingApproval } from '../discord/pending-notification';
import type { DiscordRest } from '../discord/rest';
import type { ActionDataById, ActionId } from '../actions/ids';
import { ACTION_IDS } from '../actions/ids';
import type { ActionErrorCode } from '../actions/error';
import type { ActionOutcome } from '../actions/outcome';
import { actionCatalog } from '../actions/registry';
import { discordAvatarUrl } from '../auth/discord-oauth';
export type { ApplyApiType } from './apply';

const SNOWFLAKE_PATTERN = /^\d{17,20}$/;

export type RunAction = <K extends ActionId>(actionId: K, input: Record<string, unknown>) => Promise<ActionOutcome<ActionDataById[K]>>;

export type ResolvePending = (verb: 'approve' | 'deny', id: string) => Promise<ActionOutcome>;

type ApiEnv = {
	Variables: {
		store: StoreApi;
		rest: DiscordRest;
		runAction: RunAction;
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
	return isAssignableGrade(grade) ? grade : null;
}

function parseRemovableGrade(value: string): number | null {
	if (!/^\d+$/.test(value)) return null;
	const grade = Number(value);
	return isStoredGrade(grade) ? grade : null;
}

function parseFiscalYear(value: string): number | null {
	if (!/^\d+$/.test(value)) return null;
	const fiscalYear = Number(value);
	return Number.isInteger(fiscalYear) && fiscalYear >= 2000 && fiscalYear <= 2100 ? fiscalYear : null;
}

function parseGradeQuery(value: string | undefined): number | undefined | null {
	if (value === undefined) return undefined;
	if (!/^\d+$/.test(value)) return null;
	const grade = Number(value);
	return Number.isSafeInteger(grade) ? grade : null;
}

function parseMemberStatus(value: string | undefined): MemberStatus | undefined | null {
	if (value === undefined) return undefined;
	switch (value) {
		case 'pending':
		case 'active':
		case 'left':
			return value;
		default:
			return null;
	}
}

function pendingProfile(input: Record<string, unknown>): Record<string, string> {
	const profile = input.profile;
	if (typeof profile !== 'object' || profile === null || Array.isArray(profile)) return {};
	return Object.fromEntries(Object.entries(profile).filter((entry): entry is [string, string] => typeof entry[1] === 'string'));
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
	return async (c: Context<ApiEnv, `/pending/:id/${typeof verb}`>) => {
		const outcome = await c.get('resolvePending')(verb, c.req.param('id'));
		if (outcome.status === 'error') {
			return c.json({ ok: false, message: outcome.message }, actionErrorStatus(outcome.code));
		}
		return c.json({ ok: true, message: outcome.message });
	};
}

export const api = new Hono<ApiEnv>()
	.get('/actions', async (c) => {
		return c.json({ actions: actionCatalog() });
	})
	.get('/settings', async (c) => {
		return c.json({ settings: await c.get('store').getSettings() });
	})
	.get('/roles', async (c) => {
		try {
			const rest = c.get('rest');
			const [roles, bot, settings] = await Promise.all([
				rest.getGuildRoles(),
				rest.getCurrentUserGuildMember(),
				c.get('store').getSettings(),
			]);
			const existingRoleIds = new Set(roles.map((role) => role.id));
			const missingGradeRoles = staleGradeRoles(settings.gradeRoleIds, existingRoleIds);
			return c.json({ roles: assignableRoles(roles, rest.guildId, bot.roles), missingGradeRoles });
		} catch (error) {
			logError('api: failed to fetch guild roles', error);
			return c.json({ error: 'failed to fetch guild roles' }, 502);
		}
	})
	.get('/channels', async (c) => {
		try {
			const channels = await c.get('rest').getGuildChannels();
			return c.json({ channels: approvalChannels(channels) });
		} catch (error) {
			logError('api: failed to fetch guild channels', error);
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

			const outcome = await c.get('runAction')(ACTION_IDS.memberRolesSet, { grade, roleId });
			if (outcome.status === 'error') return c.json({ error: outcome.message }, actionErrorStatus(outcome.code));
			if (outcome.data === null) return c.json({ error: '設定を取得できませんでした。' }, 500);
			const { settings } = outcome.data;
			return c.json({ settings });
		},
	)
	.delete('/settings/grade-roles/:grade', async (c) => {
		const grade = parseRemovableGrade(c.req.param('grade'));
		if (grade === null) return c.json({ error: 'grade must be an integer between 1 and 99' }, 400);

		const outcome = await c.get('runAction')(ACTION_IDS.memberRolesClear, { grade });
		if (outcome.status === 'error') return c.json({ error: outcome.message }, actionErrorStatus(outcome.code));
		if (outcome.data === null) return c.json({ error: '設定を取得できませんでした。' }, 500);
		const { settings } = outcome.data;
		return c.json({ settings });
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
			const outcome = await c.get('runAction')(ACTION_IDS.pendingChannelSet, { channelId });
			if (outcome.status === 'error') return c.json({ error: outcome.message }, actionErrorStatus(outcome.code));
			if (outcome.data === null) return c.json({ error: '設定を取得できませんでした。' }, 500);
			const { settings } = outcome.data;
			return c.json({ settings });
		},
	)
	.delete('/settings/approval-channel', async (c) => {
		const outcome = await c.get('runAction')(ACTION_IDS.pendingChannelClear, {});
		if (outcome.status === 'error') return c.json({ error: outcome.message }, actionErrorStatus(outcome.code));
		if (outcome.data === null) return c.json({ error: '設定を取得できませんでした。' }, 500);
		const { settings } = outcome.data;
		return c.json({ settings });
	})
	.put(
		'/settings/auto-rollover',
		validator('json', (value, c) => {
			const autoRollover = typeof value === 'object' && value !== null ? (value as { autoRollover?: unknown }).autoRollover : undefined;
			if (typeof autoRollover !== 'boolean') {
				return c.json({ error: 'autoRollover must be a boolean' }, 400);
			}
			return { autoRollover };
		}),
		async (c) => {
			const { autoRollover } = c.req.valid('json');
			const outcome = await c.get('runAction')(ACTION_IDS.settingsAutoRolloverSet, { autoRollover });
			if (outcome.status === 'error') return c.json({ error: outcome.message }, actionErrorStatus(outcome.code));
			if (outcome.data === null) return c.json({ error: '設定を取得できませんでした。' }, 500);
			const { settings } = outcome.data;
			return c.json({ settings });
		},
	)
	.get('/pending', async (c) => {
		const rows = await c.get('store').listPendingDetails('open');
		const pending = rows.map((row) => ({
			id: row.id,
			actionId: row.actionId,
			fields: row.fields.map(({ label, value, emphasis }) => ({ label, value, emphasis })),
			profile: pendingProfile(row.input),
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
		const store = c.get('store');
		const pending = await store.getPending(c.req.param('id'));
		if (!pending) return c.json({ error: '対象の申請が見つかりません。' }, 404);
		if (pending.state !== 'open') return c.json({ error: '承認待ちの申請ではありません。' }, 409);

		const channelId = (await store.getSettings()).approvalChannelId;
		if (channelId === null) {
			return c.json({ error: '承認依頼の通知先が設定されていません。設定ページでチャンネルを選んでください。' }, 400);
		}
		// この API は設定不備を 400、Discord 送信失敗を 502 で返す必要があるため、エラーを握りつぶす deliverPendingApproval は使わない。
		try {
			const message = await notifyPendingApproval({ channelId, rest: c.get('rest'), pending });
			await store.recordPendingApprovalMessage(pending.id, { channelId, messageId: message.id });
		} catch (error) {
			logError('api: failed to notify pending approval', error, { pendingId: pending.id });
			return c.json({ error: 'Discord に送信できませんでした。bot がそのチャンネルに送信できるか確認してください。' }, 502);
		}
		return c.json({ ok: true, message: '承認依頼を送り直しました。' });
	})
	.get('/role-queue', async (c) => {
		const store = c.get('store');
		const [queue, failed, recent] = await Promise.all([
			store.roleQueueStatus(),
			store.listRoleJobs({ states: ['failed'], limit: 10 }),
			store.listRoleJobs({ limit: 20 }),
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
	.get('/members/sync-status', async (c) => {
		const store = c.get('store');
		const [sync, queue] = await Promise.all([store.getSyncState(), store.roleQueueStatus()]);
		c.header('Cache-Control', 'private, no-store');
		return c.json({ ...sync, queue });
	})
	.get('/members', async (c) => {
		const status = parseMemberStatus(c.req.query('status'));
		if (status === null) return c.json({ error: 'status must be one of pending, active, left' }, 400);
		const grade = parseGradeQuery(c.req.query('grade'));
		if (grade === null) return c.json({ error: 'grade must be an integer' }, 400);
		const members = await c.get('store').listDashboardMembers({ status, grade });
		c.header('Cache-Control', 'private, no-store');
		return c.json({ members });
	})
	.post('/members/sync', async (c) => {
		const outcome = await c.get('runAction')(ACTION_IDS.memberSync, {});
		if (outcome.status === 'error') return c.json({ error: outcome.message }, actionErrorStatus(outcome.code));
		const data = outcome.data ?? {};
		return c.json({ ...data, status: await c.get('store').roleQueueStatus() });
	})
	.post('/members/:discordId/sync', async (c) => {
		const discordId = c.req.param('discordId');
		if (!SNOWFLAKE_PATTERN.test(discordId)) return c.json({ error: 'discordId must be a 17-20 digit string' }, 400);

		const outcome = await c.get('runAction')(ACTION_IDS.memberSync, { user: discordId });
		if (outcome.status === 'error') return c.json({ error: outcome.message }, actionErrorStatus(outcome.code));
		const data = outcome.data ?? {};
		return c.json({ ...data, status: await c.get('store').roleQueueStatus() });
	})
	.put(
		'/members/:discordId/grade',
		validator('json', (value, c) => {
			const grade = typeof value === 'object' && value !== null ? (value as { grade?: unknown }).grade : undefined;
			if (grade === null) return { grade: null };
			if (typeof grade !== 'number' || !isAssignableGrade(grade)) {
				return c.json({ error: 'grade must be one of 1-6, 10, or null' }, 400);
			}
			return { grade };
		}),
		async (c) => {
			const discordId = c.req.param('discordId');
			if (!SNOWFLAKE_PATTERN.test(discordId)) return c.json({ error: 'discordId must be a 17-20 digit string' }, 400);
			const { grade } = c.req.valid('json');

			const outcome = await c.get('runAction')(ACTION_IDS.memberGrade, {
				user: discordId,
				...(grade === null ? {} : { grade }),
			});
			if (outcome.status === 'error') return c.json({ error: outcome.message }, actionErrorStatus(outcome.code));
			if (outcome.data === null) return c.json({ error: '部員を取得できませんでした。' }, 500);
			const { member, roleSync } = outcome.data;
			return c.json({ member, roleSync, message: outcome.message });
		},
	)
	.post('/members/:discordId/reset', async (c) => {
		const discordId = c.req.param('discordId');
		if (!SNOWFLAKE_PATTERN.test(discordId)) return c.json({ error: 'discordId must be a 17-20 digit string' }, 400);

		const outcome = await c.get('runAction')(ACTION_IDS.memberReset, { user: discordId });
		if (outcome.status === 'error') return c.json({ error: outcome.message }, actionErrorStatus(outcome.code));
		return c.json({ message: outcome.message, pendingId: outcome.pendingId });
	})
	.get('/members/:discordId', async (c) => {
		const discordId = c.req.param('discordId');
		if (!SNOWFLAKE_PATTERN.test(discordId)) return c.json({ error: 'discordId must be a 17-20 digit string' }, 400);
		const detail = await c.get('store').getMemberDetail(discordId);
		if (!detail) return c.json({ error: 'not found' }, 404);
		c.header('Cache-Control', 'private, no-store');
		return c.json({
			member: detail.member,
			avatarUrl: discordAvatarUrl(detail.member.discordId, detail.member.avatar ?? null),
			profile: detail.profile,
			history: detail.history,
		});
	})
	.get('/years/:fiscalYear/rollover', async (c) => {
		const fiscalYear = parseFiscalYear(c.req.param('fiscalYear'));
		if (fiscalYear === null) return c.json({ error: 'fiscalYear must be an integer between 2000 and 2100' }, 400);
		const store = c.get('store');
		const [open, campaign] = await Promise.all([store.getOpenPromotionCampaign(), store.getPromotionCampaign(fiscalYear)]);
		if (campaign !== null) {
			const targets = await store.listPromotionTargets(fiscalYear);
			return c.json({
				open: open === null ? null : promotionCampaignView(open),
				campaign: promotionCampaignView(campaign),
				previewTargets: [],
				transitions: [],
				excludedCount: 0,
				targets: targets.map((target) => ({
					discordId: target.discordId,
					gradeFrom: target.gradeFrom,
					gradeTo: target.gradeTo,
					dmState: target.dmState,
					dmError: target.dmError,
					answeredAt: target.answeredAt,
					choice: target.choice,
					note: target.note,
				})),
			});
		}
		const preview = promotionPreview(await store.listMembers({ status: 'active' }));
		return c.json({
			open: open === null ? null : promotionCampaignView(open),
			campaign: null,
			previewTargets: preview.targets,
			transitions: preview.transitions,
			excludedCount: preview.excludedCount,
			targets: [],
		});
	})
	.post('/years/:fiscalYear/rollover', async (c) => {
		const fiscalYear = parseFiscalYear(c.req.param('fiscalYear'));
		if (fiscalYear === null) return c.json({ error: 'fiscalYear must be an integer between 2000 and 2100' }, 400);

		const outcome = await c.get('runAction')(ACTION_IDS.yearRollover, { fiscal_year: fiscalYear });
		if (outcome.status === 'error') return c.json({ error: outcome.message }, actionErrorStatus(outcome.code));
		return c.json({ message: outcome.message, pendingId: outcome.pendingId });
	});

export type ApiType = typeof api;
