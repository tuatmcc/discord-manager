import type { RoleJobView, RoleQueueState } from '../domain/role-job';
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

export type GradeRoleUpdate = { settings: GuildSettings; conflictGrade: number | null };
/** `enqueued` は、対応を変えたことで再同期の対象になった部員数。 */
export type GradeRoleSetResult = GradeRoleUpdate & { enqueued: number };
export type GradeRoleClearResult = { settings: GuildSettings; enqueued: number };

export type ResetCounts = {
	profileFields: number;
	yearRecords: number;
	pending: number;
	promotionTargets: number;
	queuedRoles: number;
};

export type MembershipReconcileResult = {
	/** Discord への在籍を確認した部員数。 */
	checked: number;
	left: number;
	reactivated: number;
};

export type GuildStoreApi = {
	listMembers(filter?: { status?: string; grade?: number }): Promise<Member[]>;
	listDashboardMembers(filter?: {
		status?: string;
		grade?: number;
	}): Promise<(Member & { fullName: string | null; department: string | null })[]>;
	getMember(discordId: string): Promise<Member | null>;
	getMemberDetail(discordId: string): Promise<MemberDetail | null>;
	upsertMember(input: NewMember): Promise<Member>;
	setMemberGrade(discordId: string, grade: number | null): Promise<Member | null>;
	reconcileMembership(): Promise<MembershipReconcileResult>;

	getSettings(): Promise<GuildSettings>;
	setSetting(key: string, value: string): Promise<GuildSettings>;
	setGradeRole(grade: number, roleId: string): Promise<GradeRoleSetResult>;
	clearGradeRole(grade: number): Promise<GradeRoleClearResult>;
	setApprovalChannel(channelId: string | null): Promise<GuildSettings>;

	syncMemberRoles(discordId: string): Promise<{ queued: number }>;
	/** 削除済みロールの対応を解除してから、全員を再同期キューに積む。 */
	enqueueRoleResync(): Promise<{ enqueued: number; clearedRoles: number }>;
	/** `resyncing` / `resyncFailed` は再同期キューの人数。 */
	roleQueueStatus(): Promise<{ queued: number; done: number; failed: number; resyncing: number; resyncFailed: number }>;
	/** 新しい順。 */
	listRoleJobs(input?: { states?: RoleQueueState[]; limit?: number }): Promise<RoleJobView[]>;

	resetStats(discordId: string): Promise<ResetCounts>;
	resetMember(discordId: string): Promise<ResetCounts>;
	queueRoleRemovals(discordId: string, roleIds: readonly string[]): Promise<{ queued: number }>;

	getPromotionCampaign(fiscalYear: number): Promise<PromotionCampaign | null>;
	getOpenPromotionCampaign(): Promise<PromotionCampaign | null>;
	/** 期限を過ぎたまま alarm が動かなかったキャンペーンを閉じる。 */
	closeExpiredPromotionCampaign(now?: number): Promise<{ fiscalYear: number; unanswered: number } | null>;
	startPromotionCampaign(
		fiscalYear: number,
		deadlineAt: number,
		origin: string | null,
	): Promise<{ created: boolean; campaign: PromotionCampaign; targets: PromotionTarget[] }>;
	listPromotionTargets(fiscalYear: number): Promise<PromotionTarget[]>;
	markPromotionDm(fiscalYear: number, discordId: string, state: 'sent' | 'failed', error?: string | null): Promise<void>;

	snapshotYear(fiscalYear?: number): Promise<{ fiscalYear: number; count: number }>;
	listYearRecords(fiscalYear: number): Promise<YearRecord[]>;

	createPending(input: {
		actionId: string;
		input: Record<string, unknown>;
		fields?: PendingField[];
		summary: string;
		requestedBy: string;
		ttlMs?: number;
	}): Promise<PendingAction>;
	getPending(id: string): Promise<PendingAction | null>;
	listPending(state?: string): Promise<PendingActionView[]>;
	/** 状態を問わず、新しい順。 */
	listApplyPending(discordId: string): Promise<PendingActionView[]>;
	/** 入部申請の承認待ちを原子的に作る（開いている申請や既存部員があれば作らない）。 */
	createApplyPending(input: {
		user: string;
		actionId: string;
		input: Record<string, unknown>;
		fields?: PendingField[];
		summary: string;
		requestedBy: string;
	}): Promise<{ created: true; pending: PendingAction } | { created: false; reason: 'open' | 'member'; pending?: PendingActionView }>;
	resolvePending(id: string, state: Exclude<PendingState, 'open'>, resolvedBy: string): Promise<boolean>;

	recordAudit(entry: AuditEntry): Promise<void>;
	listAudit(limit?: number): Promise<{ at: number; actorId: string; action: string; target: string | null }[]>;
};
