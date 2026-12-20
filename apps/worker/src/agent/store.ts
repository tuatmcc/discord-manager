import type {
	GradeRoleClearResult,
	GradeRoleSetResult,
	MemberRoleApplyResult,
	MemberRoleSyncResult,
	MemberSyncResult,
	PendingApprovalMessage,
	StoreApi,
} from '../store/contract';
import type { APIRole } from 'discord-api-types/v10';
import type { RoleJobView, RoleOp, RoleQueueState } from '../domain/role-job';
import { DurableObject } from 'cloudflare:workers';
import { REGISTER_EXECUTE_ACTION_ID } from '../domain/apply';
import * as queries from './queries';
import { deliverPromotionDms, PROMOTION_DM_BATCH_DELAY_MS } from './promotion-dm';
import {
	claimDueResync,
	enqueueResyncJob,
	enqueueRoleOp as enqueueRoleOpRow,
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
import {
	applyMemberRoles as applyMemberRolesFor,
	clearGradeRole as clearGradeRoleRows,
	enqueueAllResync,
	setGradeRole as setGradeRoleRows,
	syncMemberRoles as syncMemberRolesFor,
} from './role-sync-service';
import { reconcileMember, reconcileMembership as reconcileMembershipWithDiscord } from './membership-sync';
import { and, asc, desc, eq, sql } from 'drizzle-orm';
import { createDatabase, migrateDatabase, type Database } from './database';
import { auditLog, pendingActions, pendingApprovalMessages } from './schema';
import { discordRestFor, type DiscordRest } from '../discord/rest';
import { guildRoleCatalog } from '../discord/roles';
import type { GuildRoleCatalog } from '../domain/role-catalog';
import { logError } from '../discord/errors';
import { deliverPendingApproval } from '../discord/pending-notification';
import { promotionUnreachablePending } from '../discord/pending-presentation';
import { promotionUnreachableInputSignature } from '../store/promotion-unreachable';
import type {
	PendingField,
	PromotionCampaign,
	PromotionTarget,
	AuditEntry,
	Settings,
	Member,
	MemberDetail,
	MemberStatus,
	NewMember,
	PendingAction,
	PendingActionView,
	PendingState,
	SyncSource,
	SyncStateView,
} from '../domain/types';
import { newId } from '../lib/id';

const DEFAULT_PENDING_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const ROLE_START_DELAY_MS = 500;
const ROLE_CATALOG_CACHE_MS = 60_000;

type PendingRow = typeof pendingActions.$inferSelect;
type PendingViewRow = Omit<PendingRow, 'inputJson' | 'inputSignature'>;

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
	return {
		...toPendingView(row),
		input: JSON.parse(row.inputJson) as Record<string, unknown>,
		inputSignature: row.inputSignature,
	};
}

function parsePendingFields(json: string): PendingField[] {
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

export class Store extends DurableObject<Env> implements StoreApi {
	private readonly db: Database;
	private guildRolesCache: { fetchedAt: number; roles: APIRole[] } | null = null;
	private botRoleIdsCache: { fetchedAt: number; roleIds: string[] } | null = null;

	constructor(ctx: DurableObjectState, env: Env) {
		super(ctx, env);
		this.db = createDatabase(ctx.storage);
		void ctx.blockConcurrencyWhile(async () => {
			await migrateDatabase(ctx.storage);
			if (nextDueDelay(this.db) !== null || nextResyncDueDelay(this.db) !== null || queries.getOpenPromotionCampaign(this.db) !== null) {
				await this.scheduleAlarm(1_000);
			}
		});
	}

	listMembers(filter: { status?: MemberStatus; grade?: number } = {}): Member[] {
		return queries.listMembers(this.db, filter);
	}

	listDashboardMembers(filter: { status?: MemberStatus; grade?: number } = {}) {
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

	getSettings(): Settings {
		return queries.readSettings(this.db);
	}

	async setGradeRole(grade: number, roleId: string): Promise<GradeRoleSetResult> {
		const result = await setGradeRoleRows({
			db: this.db,
			grade,
			roleId,
			existingRoleIds: await this.removalRoleIds(grade),
		});
		await this.scheduleRoleWorkIfPending();
		return result;
	}

	async clearGradeRole(grade: number): Promise<GradeRoleClearResult> {
		const result = await clearGradeRoleRows({ db: this.db, grade, existingRoleIds: await this.removalRoleIds(grade) });
		await this.scheduleRoleWorkIfPending();
		return result;
	}

	private async removalRoleIds(grade: number): Promise<ReadonlySet<string> | undefined> {
		if ((queries.readSettings(this.db).gradeRoleIds[grade] ?? null) === null) return undefined;
		return this.guildRoleIds(discordRestFor(this.env));
	}

	private gradeRoleSnapshot(): string {
		return JSON.stringify(queries.readSettings(this.db).gradeRoleIds);
	}

	setApprovalChannel(channelId: string | null): Settings {
		return queries.setApprovalChannel(this.db, channelId);
	}

	setAutoRollover(enabled: boolean): Settings {
		return queries.setAutoRollover(this.db, enabled);
	}

	private async scheduleAlarm(delayMs: number): Promise<void> {
		const now = Date.now();
		const at = now + Math.max(0, delayMs);
		const current = await this.ctx.storage.getAlarm();
		// alarm 実行中は getAlarm() が実行中の（過去の）時刻を返すことがある。過去の予約は
		// 無いものとして扱わないと、その中の再予約が握り潰される。
		if (current !== null && current > now && current <= at) return;
		await this.ctx.storage.setAlarm(at);
	}

	async syncMembers(discordId?: string, source: SyncSource = 'manual'): Promise<MemberSyncResult> {
		const rest = discordRestFor(this.env);
		const membership =
			discordId === undefined
				? await reconcileMembershipWithDiscord({ db: this.db, rest })
				: await reconcileMember({ db: this.db, rest, discordId });
		if (discordId === undefined) queries.recordSync(this.db, source);

		let enqueued = 0;
		if (discordId === undefined) {
			enqueued = enqueueAllResync(this.db);
		} else if (queries.getMember(this.db, discordId)?.status === 'active' && enqueueResyncJob(this.db, discordId)) {
			enqueued = 1;
		}
		if (enqueued > 0 || nextResyncDueDelay(this.db) !== null) {
			await this.scheduleAlarm(ROLE_START_DELAY_MS);
		}
		return { ...membership, enqueued };
	}

	getSyncState(): SyncStateView {
		return queries.readSyncState(this.db);
	}

	async syncMemberRoles(discordId: string): Promise<MemberRoleSyncResult> {
		const rest = discordRestFor(this.env);
		let existingRoleIds: ReadonlySet<string>;
		try {
			existingRoleIds = await this.guildRoleIds(rest);
		} catch (error) {
			logError('role sync: failed to fetch guild roles', error, { discordId });
			return { queued: 0, blocker: 'unavailable', error: error instanceof Error ? error.message : String(error) };
		}
		const result = await syncMemberRolesFor({
			db: this.db,
			rest,
			discordId,
			existingRoleIds,
		});
		if (result.queued > 0) await this.scheduleAlarm(ROLE_START_DELAY_MS);
		return result;
	}

	async applyMemberRoles(discordId: string): Promise<MemberRoleApplyResult> {
		const rest = discordRestFor(this.env);
		const result = await applyMemberRolesFor({
			db: this.db,
			rest,
			discordId,
			existingRoleIds: await this.guildRoleIds(rest),
		});
		if (result.queued > 0) await this.scheduleAlarm(ROLE_START_DELAY_MS);
		return result;
	}

	async enqueueRoleResync(): Promise<{ enqueued: number }> {
		const enqueued = enqueueAllResync(this.db);
		if (enqueued > 0 || nextDueDelay(this.db) !== null || nextResyncDueDelay(this.db) !== null) {
			await this.scheduleAlarm(ROLE_START_DELAY_MS);
		}
		return { enqueued };
	}

	private async scheduleRoleWorkIfPending(): Promise<void> {
		if (nextDueDelay(this.db) !== null || nextResyncDueDelay(this.db) !== null) {
			await this.scheduleAlarm(ROLE_START_DELAY_MS);
		}
	}

	private async guildRoles(rest: DiscordRest): Promise<APIRole[]> {
		const cached = this.guildRolesCache;
		if (cached !== null && Date.now() - cached.fetchedAt < ROLE_CATALOG_CACHE_MS) return cached.roles;

		const roles = await rest.getGuildRoles();
		this.guildRolesCache = { fetchedAt: Date.now(), roles };
		return roles;
	}

	private async botRoleIds(rest: DiscordRest): Promise<string[]> {
		const cached = this.botRoleIdsCache;
		if (cached !== null && Date.now() - cached.fetchedAt < ROLE_CATALOG_CACHE_MS) return cached.roleIds;

		const bot = await rest.getCurrentUserGuildMember();
		this.botRoleIdsCache = { fetchedAt: Date.now(), roleIds: bot.roles };
		return bot.roles;
	}

	private async guildRoleIds(rest: DiscordRest): Promise<ReadonlySet<string>> {
		const roles = await this.guildRoles(rest);
		return new Set(roles.map((role) => role.id));
	}

	async getGuildRoleCatalog(): Promise<GuildRoleCatalog> {
		const rest = discordRestFor(this.env);
		const [roles, botRoleIds] = await Promise.all([this.guildRoles(rest), this.botRoleIds(rest)]);
		return guildRoleCatalog(roles, rest.guildId, botRoleIds);
	}

	async enqueueRoleOp(input: { discordId: string; roleId: string; op: RoleOp }): Promise<{ queued: boolean }> {
		const queued = enqueueRoleOpRow(this.db, input);
		await this.scheduleRoleWorkIfPending();
		return { queued };
	}

	roleQueueStatus(): { queued: number; done: number; failed: number; resyncing: number; resyncFailed: number } {
		const resync = resyncCounts(this.db);
		return { ...queueCounts(this.db), resyncing: resync.queued, resyncFailed: resync.failed };
	}

	listRoleJobs(input: { discordId?: string; states?: RoleQueueState[]; limit?: number } = {}): RoleJobView[] {
		return listRoleJobs(this.db, { ...input, limit: input.limit ?? 20 });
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

		const gradeRolesBefore = this.gradeRoleSnapshot();
		try {
			const result = await this.syncMemberRoles(job.discordId);
			if (result.blocker === 'unavailable') throw new Error(result.error ?? 'ロール一覧を取得できませんでした');
			markResyncDone(this.db, job.discordId, now);
		} catch (error) {
			logError('role resync failed', error, { discordId: job.discordId });
			markResyncRetry(this.db, job.discordId, error instanceof Error ? error.message : String(error), now);
		}
		if (gradeRolesBefore !== this.gradeRoleSnapshot()) enqueueResyncJob(this.db, job.discordId);

		const delay = nextResyncDueDelay(this.db, now);
		if (delay === null) return null;
		return Math.min(Math.max(delay, ROLE_QUEUE_SPACING_MS), ROLE_QUEUE_MAX_DELAY_MS);
	}

	async alarm(): Promise<void> {
		const rest = discordRestFor(this.env);
		const result = await runRoleQueueOnce({
			db: this.db,
			rest,
		});
		for (const job of result.processed) {
			console.log('role queue', job.op, { discordId: job.discordId, roleId: job.roleId, ok: job.ok, error: job.error });
		}

		const nextResync = await this.runRoleResyncTick();
		const nextPromotion = await this.promotionTick();

		const nextRole = nextDueDelay(this.db);
		const delays = [
			nextRole === null ? null : Math.min(Math.max(nextRole, ROLE_QUEUE_SPACING_MS), ROLE_QUEUE_MAX_DELAY_MS),
			nextResync,
			nextPromotion,
		].filter((value): value is number => value !== null);
		if (delays.length > 0) await this.ctx.storage.setAlarm(Date.now() + Math.min(...delays));
	}

	async startPromotionCampaign(
		fiscalYear: number,
		deadlineAt: number,
		origin: string,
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

	closeExpiredPromotionCampaign(now: number = Date.now()): { fiscalYear: number; unanswered: number } | null {
		const open = queries.getOpenPromotionCampaign(this.db);
		if (!open || open.deadlineAt > now) return null;
		const unanswered = queries.closePromotionCampaign(this.db, open.fiscalYear, now);
		console.log('promotion campaign closed lazily', { fiscalYear: open.fiscalYear, unanswered });
		return { fiscalYear: open.fiscalYear, unanswered };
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
			const pending = this.createPending({
				...promotionUnreachablePending({
					fiscalYear: campaign.fiscalYear,
					targets,
					unreachable: delivery.unreachable,
				}),
				inputSignature: promotionUnreachableInputSignature,
			});
			await deliverPendingApproval({ store: this, rest, pending });
		}
		if (delivery.remaining > 0) return PROMOTION_DM_BATCH_DELAY_MS;
		return campaign.deadlineAt - now;
	}

	createPending(input: {
		actionId: string;
		input: Record<string, unknown>;
		inputSignature: string;
		fields: PendingField[];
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
				inputSignature: input.inputSignature,
				fieldsJson: JSON.stringify(input.fields),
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
		inputSignature: string;
		fields: PendingField[];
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
			inputSignature: input.inputSignature,
			fields: input.fields,
			summary: input.summary,
			requestedBy: input.requestedBy,
		});
		return { created: true, pending };
	}

	listPending(state: PendingState = 'open'): PendingActionView[] {
		return this.db
			.select(pendingViewColumns)
			.from(pendingActions)
			.where(eq(pendingActions.state, state))
			.orderBy(asc(pendingActions.requestedAt))
			.all()
			.map(toPendingView);
	}

	listPendingDetails(state: PendingState = 'open'): PendingAction[] {
		return this.db
			.select()
			.from(pendingActions)
			.where(eq(pendingActions.state, state))
			.orderBy(asc(pendingActions.requestedAt))
			.all()
			.map(toPending);
	}

	recordPendingApprovalMessage(pendingId: string, message: PendingApprovalMessage): void {
		this.db
			.insert(pendingApprovalMessages)
			.values({ pendingId, channelId: message.channelId, messageId: message.messageId })
			.onConflictDoNothing()
			.run();
	}

	listPendingApprovalMessages(pendingId: string): PendingApprovalMessage[] {
		return this.db
			.select({
				channelId: pendingApprovalMessages.channelId,
				messageId: pendingApprovalMessages.messageId,
			})
			.from(pendingApprovalMessages)
			.where(eq(pendingApprovalMessages.pendingId, pendingId))
			.all();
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
