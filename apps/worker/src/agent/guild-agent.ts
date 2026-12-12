import type { GradeRoleSetResult, MembershipReconcileResult } from '../guild-store/contract';
import type { RoleJobView, RoleQueueState } from '../domain/role-job';
import { DurableObject } from 'cloudflare:workers';
import { parseGuildAgentName } from '../guild-store/client';
import { REGISTER_EXECUTE_ACTION_ID } from '../domain/apply';
import { fiscalYearOf } from '../domain/grade';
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
import { and, asc, desc, eq, sql } from 'drizzle-orm';
import { createDatabase, migrateDatabase, type Database } from './database';
import { auditLog, pendingActions } from './schema';
import { DiscordApiError, discordRestFor, type DiscordRest } from '../discord/rest';
import type {
	PendingField,
	PromotionCampaign,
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
const MEMBERSHIP_CHECK_CONCURRENCY = 8;

type PendingRow = typeof pendingActions.$inferSelect;
type PendingViewRow = Omit<PendingRow, 'inputJson'>;

const pendingViewColumns = {
	id: pendingActions.id,
	actionId: pendingActions.actionId,
	fieldsJson: pendingActions.fieldsJson,
	summary: pendingActions.summary,
	requestedBy: pendingActions.requestedBy,
	requestedAt: pendingActions.requestedAt,
	expiresAt: pendingActions.expiresAt,
	state: pendingActions.state,
	resolvedBy: pendingActions.resolvedBy,
	resolvedAt: pendingActions.resolvedAt,
};

function toPendingView(row: PendingViewRow): PendingActionView {
	return {
		id: row.id,
		actionId: row.actionId,
		fields: parsePendingFields(row.fieldsJson),
		summary: row.summary,
		requestedBy: row.requestedBy,
		requestedAt: row.requestedAt,
		expiresAt: row.expiresAt,
		state: row.state,
		resolvedBy: row.resolvedBy,
		resolvedAt: row.resolvedAt,
	};
}

function toPending(row: PendingRow): PendingAction {
	return { ...toPendingView(row), input: JSON.parse(row.inputJson) as Record<string, unknown> };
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
	private readonly db: Database;

	constructor(ctx: DurableObjectState, env: Env) {
		super(ctx, env);
		const guildId = parseGuildAgentName(ctx.id.name);
		if (guildId === null) {
			throw new Error(`GuildAgent は guild:<guildId> という名前でしか作れない: ${ctx.id.name ?? '(名前なし)'}`);
		}
		this.guildId = guildId;
		this.db = createDatabase(ctx.storage);
		void ctx.blockConcurrencyWhile(async () => {
			await migrateDatabase(ctx.storage);
			if (nextDueDelay(this.db) !== null || nextResyncDueDelay(this.db) !== null || queries.getOpenPromotionCampaign(this.db) !== null) {
				await this.scheduleAlarm(1_000);
			}
		});
	}

	listMembers(filter: { status?: string; grade?: number } = {}): Member[] {
		return queries.listMembers(this.db, filter);
	}

	listDashboardMembers(filter: { status?: string; grade?: number } = {}) {
		return queries.listDashboardMembers(this.db, filter);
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

	setApprovalChannel(channelId: string | null): GuildSettings {
		const db = this.db;
		queries.clearSetting(db, queries.SETTINGS_KEYS.legacyApplyApprovalChannel);
		if (channelId === null) queries.clearSetting(db, queries.SETTINGS_KEYS.approvalChannel);
		else queries.writeSetting(db, queries.SETTINGS_KEYS.approvalChannel, channelId);
		return queries.readSettings(db);
	}

	private async scheduleAlarm(delayMs: number): Promise<void> {
		const at = Date.now() + Math.max(0, delayMs);
		const current = await this.ctx.storage.getAlarm();
		if (current !== null && current <= at) return;
		await this.ctx.storage.setAlarm(at);
	}

	/**
	 * Discord サーバーへの在籍状況を登録情報に反映する。サーバーにいない在籍者を脱退にし、
	 * 戻ってきた脱退者を在籍に戻す。
	 */
	async reconcileMembership(): Promise<MembershipReconcileResult> {
		const members = queries.listMembers(this.db).filter((member) => member.status === 'active' || member.status === 'left');
		if (members.length === 0) return { checked: 0, left: 0, reactivated: 0 };

		const rest = discordRestFor(this.env);
		const present = new Set<string>();
		for (let index = 0; index < members.length; index += MEMBERSHIP_CHECK_CONCURRENCY) {
			const chunk = members.slice(index, index + MEMBERSHIP_CHECK_CONCURRENCY);
			const results = await Promise.all(
				chunk.map(async (member) => ({
					discordId: member.discordId,
					present: await this.isGuildMember(rest, member.discordId),
				})),
			);
			for (const result of results) {
				if (result.present) present.add(result.discordId);
			}
		}

		const leaving = members.filter((member) => member.status === 'active' && !present.has(member.discordId));
		const returning = members.filter((member) => member.status === 'left' && present.has(member.discordId));
		if (leaving.length > 1 && leaving.length === members.filter((member) => member.status === 'active').length) {
			throw new Error('全員がサーバーにいないと判定されたため、同期を中断しました。Discord の接続状態を確認してください。');
		}

		const now = Date.now();
		for (const member of leaving) queries.markMemberLeft(this.db, member.discordId, now);
		for (const member of returning) queries.markMemberPresent(this.db, member.discordId, now);

		for (const member of returning) {
			try {
				await this.syncMemberRoles(member.discordId);
			} catch (error) {
				console.error('role sync failed after reactivation', { discordId: member.discordId, error: String(error) });
			}
		}

		return { checked: members.length, left: leaving.length, reactivated: returning.length };
	}

	private async isGuildMember(rest: DiscordRest, discordId: string): Promise<boolean> {
		try {
			const member = await rest.getMember(this.guildId, discordId);
			queries.setMemberUsername(this.db, discordId, member.user.username);
			return true;
		} catch (error) {
			if (error instanceof DiscordApiError && error.status === 404) return false;
			throw error;
		}
	}

	async syncMemberRoles(discordId: string): Promise<{ queued: number }> {
		const member = this.getMember(discordId);
		if (!member) return { queued: 0 };

		const settings = queries.readSettings(this.db);
		const rest = discordRestFor(this.env);
		let actualRoleIds: string[] = [];
		try {
			const discordMember = await rest.getMember(this.guildId, discordId);
			actualRoleIds = discordMember.roles;
			queries.setMemberUsername(this.db, discordId, discordMember.user.username);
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
		const rest = discordRestFor(this.env);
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
		origin: string | null,
	): Promise<{ created: boolean; campaign: PromotionCampaign; targets: PromotionTarget[] }> {
		const db = this.db;
		const result = queries.startPromotionCampaign(db, { fiscalYear, startedAt: Date.now(), deadlineAt, origin });
		if (result.created) await this.scheduleAlarm(PROMOTION_DM_BATCH_DELAY_MS);
		return result;
	}

	getPromotionCampaign(fiscalYear: number): PromotionCampaign | null {
		return queries.getPromotionCampaign(this.db, fiscalYear);
	}

	getOpenPromotionCampaign(): PromotionCampaign | null {
		return queries.getOpenPromotionCampaign(this.db);
	}

	listPromotionTargets(fiscalYear: number): PromotionTarget[] {
		return queries.listPromotionTargets(this.db, fiscalYear);
	}

	markPromotionDm(fiscalYear: number, discordId: string, state: 'sent' | 'failed', error: string | null = null): void {
		queries.markPromotionDm(this.db, fiscalYear, discordId, state, error);
	}

	/**
	 * 次の処理までのミリ秒を返す（処理が無ければ null）。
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

		const rest = discordRestFor(this.env);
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
				summary: `${campaign.fiscalYear}年度の一括進級: DM を送信できなかった人 ${delivery.unreachable.length} 名`,
				fields: [
					{ label: '年度', value: `${campaign.fiscalYear}年度` },
					{ label: 'DM 送信', value: `${sent} / ${targets.length} 名` },
					{ label: '送信できなかった人', value: delivery.unreachable.map((target) => `<@${target.discordId}>`).join(', '), emphasis: true },
					{
						label: '対応',
						value:
							'DM を受け取れない設定になっている可能性があります。サーバー内で確認し、必要ならダッシュボードの部員詳細で学年を直してください。',
					},
				],
				requestedBy: 'system',
			});
		}
		if (delivery.remaining > 0) return PROMOTION_DM_BATCH_DELAY_MS;
		return campaign.deadlineAt - now;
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
		this.db
			.insert(pendingActions)
			.values({
				id,
				actionId: input.actionId,
				inputJson: JSON.stringify(input.input),
				fieldsJson: input.fields && input.fields.length > 0 ? JSON.stringify(input.fields) : null,
				summary: input.summary,
				requestedBy: input.requestedBy,
				requestedAt: now,
				expiresAt: now + (input.ttlMs ?? DEFAULT_PENDING_TTL_MS),
			})
			.run();
		const created = this.getPending(id);
		if (!created) throw new Error('pending create failed');
		return created;
	}

	getPending(id: string): PendingAction | null {
		const row = this.db.select().from(pendingActions).where(eq(pendingActions.id, id)).get();
		return row ? toPending(row) : null;
	}

	listApplyPending(discordId: string): PendingActionView[] {
		return this.db
			.select(pendingViewColumns)
			.from(pendingActions)
			.where(
				and(
					eq(pendingActions.actionId, REGISTER_EXECUTE_ACTION_ID),
					sql`json_extract(${pendingActions.inputJson}, '$.user') = ${discordId}`,
				),
			)
			.orderBy(desc(pendingActions.requestedAt))
			.all()
			.map(toPendingView);
	}

	/**
	 * 確認してから作るので、途中で別のリクエストが割り込むと二重申請になる。
	 * Durable Object は await を挟まないメソッドを最後まで実行するため、ここは同期のまま保つこと。
	 */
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
		return this.db
			.select(pendingViewColumns)
			.from(pendingActions)
			.where(eq(pendingActions.state, state as PendingState))
			.orderBy(asc(pendingActions.requestedAt))
			.all()
			.map(toPendingView);
	}

	resolvePending(id: string, state: Exclude<PendingState, 'open'>, resolvedBy: string): boolean {
		const updated = this.db
			.update(pendingActions)
			.set({ state, resolvedBy, resolvedAt: Date.now() })
			.where(and(eq(pendingActions.id, id), eq(pendingActions.state, 'open')))
			.returning({ id: pendingActions.id })
			.all();
		return updated.length === 1;
	}

	recordAudit(entry: AuditEntry): void {
		this.db
			.insert(auditLog)
			.values({
				id: newId('au'),
				at: Date.now(),
				actorId: entry.actorId,
				action: entry.action,
				target: entry.target ?? null,
				detailJson: entry.detail === undefined || entry.detail === null ? null : JSON.stringify(entry.detail),
			})
			.run();
	}

	listAudit(limit = 20): { at: number; actorId: string; action: string; target: string | null }[] {
		return this.db
			.select({ at: auditLog.at, actorId: auditLog.actorId, action: auditLog.action, target: auditLog.target })
			.from(auditLog)
			.orderBy(desc(auditLog.at))
			.limit(Math.min(limit, 100))
			.all();
	}
}
