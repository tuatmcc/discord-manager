import type { RoleJobView, RoleQueueState } from '../domain/role-job';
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

export type GradeRoleSetResult = { settings: GuildSettings; conflictGrade: number | null };

export type ResetCounts = {
	profileFields: number;
	yearRecords: number;
	pending: number;
	promotionTargets: number;
	queuedRoles: number;
};

export type GuildStoreApi = {
	listMembers(filter?: { status?: string; grade?: number }): Promise<Member[]>;
	getMember(discordId: string): Promise<Member | null>;
	getMemberDetail(discordId: string): Promise<MemberDetail | null>;
	upsertMember(input: NewMember): Promise<Member>;
	setMemberStatus(discordId: string, status: Member['status']): Promise<Member | null>;
	setMemberGrade(discordId: string, grade: number | null): Promise<Member | null>;

	getSettings(): Promise<GuildSettings>;
	setSetting(key: string, value: string): Promise<GuildSettings>;
	setGradeRole(grade: number, roleId: string): Promise<GradeRoleSetResult>;
	clearGradeRole(grade: number): Promise<GuildSettings>;
	setApplyApprovalChannel(channelId: string | null): Promise<GuildSettings>;

	syncMemberRoles(discordId: string): Promise<{ queued: number }>;
	enqueueRoleResync(): Promise<{ enqueued: number }>;
	/** `resyncing` / `resyncFailed` は再同期キューの人数。 */
	roleQueueStatus(): Promise<{ queued: number; done: number; failed: number; resyncing: number; resyncFailed: number }>;
	/** 新しい順。 */
	listRoleJobs(input?: { states?: RoleQueueState[]; limit?: number }): Promise<RoleJobView[]>;

	resetStats(discordId: string): Promise<ResetCounts>;
	resetMember(discordId: string): Promise<ResetCounts>;
	queueRoleRemovals(discordId: string, roleIds: readonly string[]): Promise<{ queued: number }>;

	getPromotionCampaign(fiscalYear: number): Promise<PromotionCampaign | null>;
	getOpenPromotionCampaign(): Promise<PromotionCampaign | null>;
	startPromotionCampaign(
		fiscalYear: number,
		deadlineAt: number,
	): Promise<{ created: boolean; campaign: PromotionCampaign; targets: PromotionTarget[] }>;
	listPromotionTargets(fiscalYear: number): Promise<PromotionTarget[]>;
	markPromotionDm(fiscalYear: number, discordId: string, state: 'sent' | 'failed', error?: string | null): Promise<void>;
	markPromotionOther(fiscalYear: number, discordId: string, note: string): Promise<boolean>;
	answerPromotion(
		fiscalYear: number,
		discordId: string,
		choice: PromotionChoice,
	): Promise<
		| { ok: true; gradeFrom: number; gradeTo: number; note: string | null }
		| { ok: false; reason: 'closed' | 'deadline' | 'answered' | 'not-target' | 'unknown-grade' | 'invalid' }
	>;
	correctPromotion(
		fiscalYear: number,
		discordId: string,
		grade: number,
	): Promise<
		| { ok: true; gradeFrom: number; gradeTo: number; note: string }
		| { ok: false; reason: 'closed' | 'deadline' | 'answered' | 'not-target' | 'unknown-grade' | 'invalid' }
	>;
	applyPromotionGrade(discordId: string, fiscalYear: number, grade: number, note: string | null): Promise<Member | null>;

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
