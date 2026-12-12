import type { GradeRoleSetResult } from '../guild-store/contract';
import type { RoleJobView, RoleQueueState } from '../domain/role-job';
import { DurableObject } from 'cloudflare:workers';
import { parseGuildAgentName } from '../guild-store/client';
import { REGISTER_EXECUTE_ACTION_ID } from '../domain/apply';
import { fiscalYearOf, OB_OG_GRADE } from '../domain/grade';
import { isPlausibleCorrection, PROMOTION_REMINDER_OFFSETS_MS, promotionOutcome } from '../domain/promotion';
import { promotionDmMessage } from '../discord/promotion';
import * as queries from './queries';
import { deliverPromotionDms, PROMOTION_DM_BATCH_DELAY_MS } from './promotion-dm';
import { diffGradeRoles } from '../domain/role-sync';
import {
	claimDueResync,
	enqueueResyncJob,
	listRoleJobs,
	markResyncDone,
	markResyncRetry,
	nextDueDelay,
	nextResyncDueDelay,
	queueCounts,
	queueRoleDiff,
	resyncCounts,
	ROLE_QUEUE_MAX_DELAY_MS,
	ROLE_QUEUE_SPACING_MS,
	runRoleQueueOnce,
} from './role-queue';
import { migrate, type SqlDatabase } from './sql';
import { DiscordRest } from '../discord/rest';
import type {
	PendingField,
	PromotionCampaign,
	PromotionChoice,
	PromotionTarget,
	AuditEntry,
	GuildSettings,
	Member,
	MemberDetail,
	NewMember,
	PendingAction,
	PendingActionView,
	PendingState,
	YearRecord,
} from '../domain/types';
import { newId } from '../lib/id';

const DEFAULT_PENDING_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const ROLE_START_DELAY_MS = 500;

type PendingViewRow = {
	id: string;
	action_id: string;
	fields_json: string | null;
	summary: string;
	requested_by: string;
	requested_at: number;
	expires_at: number;
	state: string;
	resolved_by: string | null;
	resolved_at: number | null;
};

type PendingRow = PendingViewRow & { input_json: string };

const PENDING_VIEW_COLUMNS = 'id, action_id, fields_json, summary, requested_by, requested_at, expires_at, state, resolved_by, resolved_at';

function toPendingView(row: PendingViewRow): PendingActionView {
	return {
		id: row.id,
		actionId: row.action_id,
		fields: parsePendingFields(row.fields_json),
		summary: row.summary,
		requestedBy: row.requested_by,
		requestedAt: row.requested_at,
		expiresAt: row.expires_at,
		state: row.state as PendingState,
		resolvedBy: row.resolved_by,
		resolvedAt: row.resolved_at,
	};
}

function toPending(row: PendingRow): PendingAction {
	return { ...toPendingView(row), input: JSON.parse(row.input_json) as Record<string, unknown> };
}

function parsePendingFields(json: string | null): PendingField[] {
	if (!json) return [];
	try {
		const parsed = JSON.parse(json) as unknown;
		if (!Array.isArray(parsed)) return [];
		return parsed.filter(
			(field): field is PendingField =>
				typeof field === 'object' &&
				field !== null &&
				typeof (field as PendingField).label === 'string' &&
				typeof (field as PendingField).value === 'string',
		);
	} catch (error) {
		throw new Error(`pending の表示項目が壊れている: ${error instanceof Error ? error.message : String(error)}`);
	}
}

export class GuildAgent extends DurableObject<Env> {
	private readonly guildId: string;
	private readonly db: SqlDatabase;

	constructor(ctx: DurableObjectState, env: Env) {
		super(ctx, env);
		const guildId = parseGuildAgentName(ctx.id.name);
		if (guildId === null) {
			throw new Error(`GuildAgent は guild:<guildId> という名前でしか作れない: ${ctx.id.name ?? '(名前なし)'}`);
		}
		this.guildId = guildId;
		const storage = ctx.storage;
		this.db = {
			exec: storage.sql.exec.bind(storage.sql) as SqlDatabase['exec'],
			transactionSync: storage.transactionSync.bind(storage),
		};
		void ctx.blockConcurrencyWhile(async () => {
			migrate(this.db);
			if (nextDueDelay(this.db) !== null || nextResyncDueDelay(this.db) !== null || queries.getOpenPromotionCampaign(this.db) !== null) {
				await this.scheduleAlarm(1_000);
			}
		});
	}

	listMembers(filter: { status?: string; grade?: number } = {}): Member[] {
		return queries.listMembers(this.db, filter);
	}

	getMember(discordId: string): Member | null {
		return queries.getMember(this.db, discordId);
	}

	getMemberDetail(discordId: string): MemberDetail | null {
		const db = this.db;
		const member = queries.getMember(db, discordId);
		if (!member) return null;
		return {
			member,
			profile: queries.getProfile(db, discordId),
			history: queries.getMemberHistory(db, discordId),
		};
	}

	upsertMember(input: NewMember): Member {
		return queries.upsertMember(this.db, input);
	}

	setMemberStatus(discordId: string, status: Member['status']): Member | null {
		return queries.setMemberStatus(this.db, discordId, status);
	}

	setMemberGrade(discordId: string, grade: number | null): Member | null {
		return queries.setMemberGrade(this.db, discordId, grade);
	}

	getSettings(): GuildSettings {
		return queries.readSettings(this.db);
	}

	setSetting(key: string, value: string): GuildSettings {
		const db = this.db;
		queries.writeSetting(db, key, value);
		return queries.readSettings(db);
	}

	setGradeRole(grade: number, roleId: string): GradeRoleSetResult {
		return queries.setGradeRole(this.db, grade, roleId);
	}

	clearGradeRole(grade: number): GuildSettings {
		const db = this.db;
		queries.clearGradeRole(db, grade);
		return queries.readSettings(db);
	}

	setApplyApprovalChannel(channelId: string | null): GuildSettings {
		const db = this.db;
		if (channelId === null) queries.clearSetting(db, queries.SETTINGS_KEYS.applyApprovalChannel);
		else queries.writeSetting(db, queries.SETTINGS_KEYS.applyApprovalChannel, channelId);
		return queries.readSettings(db);
	}

	private async scheduleAlarm(delayMs: number): Promise<void> {
		const at = Date.now() + Math.max(0, delayMs);
		const current = await this.ctx.storage.getAlarm();
		if (current !== null && current <= at) return;
		await this.ctx.storage.setAlarm(at);
	}

	async syncMemberRoles(discordId: string): Promise<{ queued: number }> {
		const member = this.getMember(discordId);
		if (!member) return { queued: 0 };

		const settings = queries.readSettings(this.db);
		const rest = new DiscordRest({ token: this.env.DISCORD_BOT_TOKEN });
		let actualRoleIds: string[] = [];
		try {
			const discordMember = await rest.getMember(this.guildId, discordId);
			actualRoleIds = discordMember.roles;
		} catch (error) {
			if ((error as { status?: number }).status === 404) return { queued: 0 };
			throw error;
		}

		const expectedGrade = member.status === 'active' ? member.grade : null;
		const drift = diffGradeRoles({ grade: expectedGrade, settings, actualRoleIds });
		const queued = queueRoleDiff(this.db, { discordId, missing: drift.missing, unexpected: drift.unexpected });
		if (queued > 0) await this.scheduleAlarm(ROLE_START_DELAY_MS);
		return { queued };
	}

	async enqueueRoleResync(): Promise<{ enqueued: number }> {
		const db = this.db;
		let enqueued = 0;
		for (const member of queries.listMembers(db)) {
			if (enqueueResyncJob(db, member.discordId)) enqueued += 1;
		}
		// 積み直せなくても、alarm が失われて止まっているキューをここで起こし直す。
		if (enqueued > 0 || nextDueDelay(db) !== null || nextResyncDueDelay(db) !== null) {
			await this.scheduleAlarm(ROLE_START_DELAY_MS);
		}
		return { enqueued };
	}

	roleQueueStatus(): { queued: number; done: number; failed: number; resyncing: number; resyncFailed: number } {
		const resync = resyncCounts(this.db);
		return { ...queueCounts(this.db), resyncing: resync.queued, resyncFailed: resync.failed };
	}

	listRoleJobs(input: { states?: RoleQueueState[]; limit?: number } = {}): RoleJobView[] {
		return listRoleJobs(this.db, { states: input.states, limit: input.limit ?? 20 });
	}

	resetStats(discordId: string) {
		return queries.resetStats(this.db, discordId);
	}

	resetMember(discordId: string) {
		return queries.resetMember(this.db, discordId);
	}

	async queueRoleRemovals(discordId: string, roleIds: readonly string[]): Promise<{ queued: number }> {
		const queued = queueRoleDiff(this.db, { discordId, missing: [], unexpected: [...roleIds] });
		if (queued > 0) await this.scheduleAlarm(ROLE_START_DELAY_MS);
		return { queued };
	}

	private async runRoleResyncTick(): Promise<number | null> {
		const now = Date.now();
		const job = claimDueResync(this.db, now);
		if (!job) return null;

		try {
			await this.syncMemberRoles(job.discordId);
			markResyncDone(this.db, job.discordId, now);
		} catch (error) {
			console.error('role resync failed', { discordId: job.discordId, error: String(error) });
			markResyncRetry(this.db, job.discordId, error instanceof Error ? error.message : String(error), now);
		}

		const delay = nextResyncDueDelay(this.db, now);
		if (delay === null) return null;
		return Math.min(Math.max(delay, ROLE_QUEUE_SPACING_MS), ROLE_QUEUE_MAX_DELAY_MS);
	}

	async alarm(): Promise<void> {
		const rest = new DiscordRest({ token: this.env.DISCORD_BOT_TOKEN });
		const result = await runRoleQueueOnce({
			db: this.db,
			guildId: this.guildId,
			rest,
		});
		for (const job of result.processed) {
			console.log('role queue', job.op, { discordId: job.discordId, roleId: job.roleId, ok: job.ok, error: job.error });
		}

		const nextResync = await this.runRoleResyncTick();
		const nextPromotion = await this.promotionTick();

		const delays = [result.nextDelayMs, nextResync, nextPromotion].filter((value): value is number => value !== null);
		if (delays.length > 0) await this.ctx.storage.setAlarm(Date.now() + Math.min(...delays));
	}

	async startPromotionCampaign(
		fiscalYear: number,
		deadlineAt: number,
	): Promise<{ created: boolean; campaign: PromotionCampaign; targets: PromotionTarget[] }> {
		const db = this.db;
		const result = queries.startPromotionCampaign(db, { fiscalYear, startedAt: Date.now(), deadlineAt });
		if (result.created) await this.scheduleAlarm(PROMOTION_DM_BATCH_DELAY_MS);
		return result;
	}

	getPromotionCampaign(fiscalYear: number): PromotionCampaign | null {
		return queries.getPromotionCampaign(this.db, fiscalYear);
	}

	getOpenPromotionCampaign(): PromotionCampaign | null {
		return queries.getOpenPromotionCampaign(this.db);
	}

	applyPromotionGrade(discordId: string, fiscalYear: number, grade: number, note: string | null): Member | null {
		const db = this.db;
		const member = queries.setMemberGrade(db, discordId, grade);
		if (!member) return null;
		queries.upsertYearRecord(db, {
			discordId,
			fiscalYear,
			grade,
			status: member.status,
			note,
			recordedAt: Date.now(),
		});
		return queries.getMember(db, discordId);
	}

	listPromotionTargets(fiscalYear: number): PromotionTarget[] {
		return queries.listPromotionTargets(this.db, fiscalYear);
	}

	markPromotionDm(fiscalYear: number, discordId: string, state: 'sent' | 'failed', error: string | null = null): void {
		queries.markPromotionDm(this.db, fiscalYear, discordId, state, error);
	}

	answerPromotion(
		fiscalYear: number,
		discordId: string,
		choice: PromotionChoice,
	):
		| { ok: true; gradeFrom: number; gradeTo: number; note: string | null }
		| { ok: false; reason: 'closed' | 'deadline' | 'answered' | 'not-target' | 'unknown-grade' | 'invalid' } {
		const db = this.db;
		const campaign = queries.getPromotionCampaign(db, fiscalYear);
		if (!campaign || campaign.closedAt !== null) return { ok: false, reason: 'closed' };
		if (Date.now() > campaign.deadlineAt) return { ok: false, reason: 'deadline' };

		const target = queries.getPromotionTarget(db, fiscalYear, discordId);
		if (!target) return { ok: false, reason: 'not-target' };
		if (target.answeredAt !== null) return { ok: false, reason: 'answered' };

		const member = queries.getMember(db, discordId);
		if (!member || member.grade === null) return { ok: false, reason: 'unknown-grade' };
		const outcome = promotionOutcome(member.grade, choice);
		if (!outcome) return { ok: false, reason: 'invalid' };

		if (!queries.markPromotionAnswered(db, fiscalYear, discordId, choice, outcome.grade, null)) {
			return { ok: false, reason: 'answered' };
		}

		const gradeFrom = member.grade;
		queries.setMemberGrade(db, discordId, outcome.grade);
		queries.upsertYearRecord(db, {
			discordId,
			fiscalYear,
			grade: outcome.grade,
			status: member.status,
			note: outcome.note,
			recordedAt: Date.now(),
		});
		return { ok: true, gradeFrom, gradeTo: outcome.grade, note: outcome.note };
	}

	correctPromotion(
		fiscalYear: number,
		discordId: string,
		grade: number,
	):
		| { ok: true; gradeFrom: number; gradeTo: number; note: string }
		| { ok: false; reason: 'closed' | 'deadline' | 'answered' | 'not-target' | 'unknown-grade' | 'invalid' } {
		const db = this.db;
		const campaign = queries.getPromotionCampaign(db, fiscalYear);
		if (!campaign || campaign.closedAt !== null) return { ok: false, reason: 'closed' };
		if (Date.now() > campaign.deadlineAt) return { ok: false, reason: 'deadline' };

		const target = queries.getPromotionTarget(db, fiscalYear, discordId);
		if (!target) return { ok: false, reason: 'not-target' };
		if (target.answeredAt !== null) return { ok: false, reason: 'answered' };

		const member = queries.getMember(db, discordId);
		if (!member || member.grade === null) return { ok: false, reason: 'unknown-grade' };
		if (!isPlausibleCorrection(member.grade, grade)) return { ok: false, reason: 'invalid' };

		if (!queries.markPromotionAnswered(db, fiscalYear, discordId, 'correct', grade, null)) {
			return { ok: false, reason: 'answered' };
		}

		const gradeFrom = member.grade;
		const note = grade === OB_OG_GRADE ? '卒業' : '本人の申告';
		queries.setMemberGrade(db, discordId, grade);
		queries.upsertYearRecord(db, {
			discordId,
			fiscalYear,
			grade,
			status: member.status,
			note,
			recordedAt: Date.now(),
		});
		return { ok: true, gradeFrom, gradeTo: grade, note };
	}

	markPromotionOther(fiscalYear: number, discordId: string, note: string): boolean {
		const db = this.db;
		const campaign = queries.getPromotionCampaign(db, fiscalYear);
		if (!campaign || campaign.closedAt !== null || Date.now() > campaign.deadlineAt) return false;
		const target = queries.getPromotionTarget(db, fiscalYear, discordId);
		if (!target || target.answeredAt !== null) return false;
		return queries.markPromotionAnswered(db, fiscalYear, discordId, 'other', null, note);
	}

	/**
	 * 次の確認までのミリ秒を返す（無ければ null）。
	 */
	async promotionTick(): Promise<number | null> {
		const db = this.db;
		const campaign = queries.getOpenPromotionCampaign(db);
		if (!campaign) return null;

		const now = Date.now();
		if (now >= campaign.deadlineAt) {
			const unanswered = queries.closePromotionCampaign(db, campaign.fiscalYear, now);
			console.log('promotion campaign closed', { fiscalYear: campaign.fiscalYear, unanswered });
			return null;
		}

		const rest = new DiscordRest({ token: this.env.DISCORD_BOT_TOKEN });
		const delivery = await deliverPromotionDms({ db, campaign, rest });
		if (delivery.unreachable !== null) {
			const targets = queries.listPromotionTargets(db, campaign.fiscalYear);
			const sent = targets.filter((target) => target.dmState === 'sent').length;
			this.createPending({
				actionId: 'member.promotion.unreachable',
				input: {
					fiscal_year: campaign.fiscalYear,
					discord_ids: delivery.unreachable.map((target) => target.discordId),
				},
				summary: `${campaign.fiscalYear}年度の進級確認: DM を送れなかった人 ${delivery.unreachable.length} 名`,
				fields: [
					{ label: '年度', value: `${campaign.fiscalYear}年度` },
					{ label: 'DM 送信', value: `${sent} / ${targets.length} 名` },
					{ label: '送れなかった人', value: delivery.unreachable.map((target) => `<@${target.discordId}>`).join(', '), emphasis: true },
					{
						label: '対応',
						value: 'DM が閉じている可能性。ギルド内で確認して、必要ならダッシュボードの部員詳細で学年を直してくれ。',
					},
				],
				requestedBy: 'system',
			});
		}
		if (delivery.remaining > 0) return PROMOTION_DM_BATCH_DELAY_MS;

		for (const target of queries.listPromotionTargets(db, campaign.fiscalYear)) {
			if (target.answeredAt !== null || target.dmState !== 'sent') continue;
			if (target.reminders >= PROMOTION_REMINDER_OFFSETS_MS.length) continue;
			const offset = PROMOTION_REMINDER_OFFSETS_MS[target.reminders];
			if (offset === undefined) continue;
			if (now < campaign.deadlineAt - offset) continue;
			try {
				const dm = await rest.createDM(target.discordId);
				await rest.sendMessage(dm.id, promotionDmMessage(campaign, target, { reminder: true }));
				queries.bumpPromotionReminder(db, campaign.fiscalYear, target.discordId);
			} catch (error) {
				console.error('promotion reminder failed', { discordId: target.discordId, error: String(error) });
				queries.markPromotionDm(db, campaign.fiscalYear, target.discordId, 'failed', String(error));
			}
		}

		let next = campaign.deadlineAt - now;
		for (const target of queries.listPromotionTargets(db, campaign.fiscalYear)) {
			if (target.answeredAt !== null || target.dmState !== 'sent') continue;
			if (target.reminders >= PROMOTION_REMINDER_OFFSETS_MS.length) continue;
			const offset = PROMOTION_REMINDER_OFFSETS_MS[target.reminders];
			if (offset === undefined) continue;
			next = Math.min(next, Math.max(0, campaign.deadlineAt - offset - now));
		}
		return next;
	}

	snapshotYear(fiscalYear?: number): { fiscalYear: number; count: number } {
		const db = this.db;
		const settings = queries.readSettings(db);
		const now = new Date();
		const year = fiscalYear ?? fiscalYearOf(now, settings.fiscalStartMonth);

		let count = 0;
		for (const member of queries.listMembers(db)) {
			if (member.status === 'left') continue;
			queries.upsertYearRecord(db, {
				discordId: member.discordId,
				fiscalYear: year,
				grade: member.grade,
				status: member.status,
				note: null,
				recordedAt: Date.now(),
			});
			count += 1;
		}
		return { fiscalYear: year, count };
	}

	listYearRecords(fiscalYear: number): YearRecord[] {
		return queries.listYearRecords(this.db, fiscalYear);
	}

	createPending(input: {
		actionId: string;
		input: Record<string, unknown>;
		fields?: PendingField[];
		summary: string;
		requestedBy: string;
		ttlMs?: number;
	}): PendingAction {
		const now = Date.now();
		const id = newId('pa');
		this.ctx.storage.sql.exec(
			`INSERT INTO pending_actions (id, action_id, input_json, fields_json, summary, requested_by, requested_at, expires_at, state)
			 VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'open')`,
			id,
			input.actionId,
			JSON.stringify(input.input),
			input.fields && input.fields.length > 0 ? JSON.stringify(input.fields) : null,
			input.summary,
			input.requestedBy,
			now,
			now + (input.ttlMs ?? DEFAULT_PENDING_TTL_MS),
		);
		const created = this.getPending(id);
		if (!created) throw new Error('pending create failed');
		return created;
	}

	getPending(id: string): PendingAction | null {
		const row = this.ctx.storage.sql.exec<PendingRow>('SELECT * FROM pending_actions WHERE id = ?', id).toArray()[0];
		return row ? toPending(row) : null;
	}

	listApplyPending(discordId: string): PendingActionView[] {
		return this.ctx.storage.sql
			.exec<PendingViewRow>(
				`SELECT ${PENDING_VIEW_COLUMNS} FROM pending_actions
				 WHERE action_id = ? AND json_extract(input_json, '$.user') = ? ORDER BY requested_at DESC`,
				REGISTER_EXECUTE_ACTION_ID,
				discordId,
			)
			.toArray()
			.map(toPendingView);
	}

	createApplyPending(input: {
		user: string;
		actionId: string;
		input: Record<string, unknown>;
		fields?: PendingField[];
		summary: string;
		requestedBy: string;
	}): { created: true; pending: PendingAction } | { created: false; reason: 'open' | 'member'; pending?: PendingActionView } {
		const open = this.listApplyPending(input.user).find((pending) => pending.state === 'open' && pending.expiresAt > Date.now());
		if (open) return { created: false, reason: 'open', pending: open };

		const member = this.getMember(input.user);
		if (member?.status === 'active') return { created: false, reason: 'member' };

		const pending = this.createPending({
			actionId: input.actionId,
			input: input.input,
			fields: input.fields,
			summary: input.summary,
			requestedBy: input.requestedBy,
		});
		return { created: true, pending };
	}

	listPending(state: string = 'open'): PendingActionView[] {
		return this.ctx.storage.sql
			.exec<PendingViewRow>(`SELECT ${PENDING_VIEW_COLUMNS} FROM pending_actions WHERE state = ? ORDER BY requested_at`, state)
			.toArray()
			.map(toPendingView);
	}

	resolvePending(id: string, state: Exclude<PendingState, 'open'>, resolvedBy: string): boolean {
		const updated = this.ctx.storage.sql
			.exec<{ id: string }>(
				`UPDATE pending_actions SET state = ?, resolved_by = ?, resolved_at = ? WHERE id = ? AND state = 'open' RETURNING id`,
				state,
				resolvedBy,
				Date.now(),
				id,
			)
			.toArray();
		return updated.length === 1;
	}

	recordAudit(entry: AuditEntry): void {
		this.ctx.storage.sql.exec(
			'INSERT INTO audit_log (id, at, actor_id, action, target, detail_json) VALUES (?, ?, ?, ?, ?, ?)',
			newId('au'),
			Date.now(),
			entry.actorId,
			entry.action,
			entry.target ?? null,
			entry.detail === undefined || entry.detail === null ? null : JSON.stringify(entry.detail),
		);
	}

	listAudit(limit = 20): { at: number; actorId: string; action: string; target: string | null }[] {
		return this.ctx.storage.sql
			.exec<{ at: number; actor_id: string; action: string; target: string | null }>(
				'SELECT at, actor_id, action, target FROM audit_log ORDER BY at DESC LIMIT ?',
				Math.min(limit, 100),
			)
			.toArray()
			.map((row) => ({ at: row.at, actorId: row.actor_id, action: row.action, target: row.target }));
	}
}
