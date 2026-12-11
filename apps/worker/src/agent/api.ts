import type { GradeRoleSetResult, ResetCounts } from './ledger';
import type { RoleJobView, RoleQueueState } from './role-queue';
import type {
	PendingField,
	PromotionCampaign,
	PromotionChoice,
	PromotionTarget,
	AuditEntry,
	GuildSettings,
	Member,
	MemberDetail,
	MemberView,
	NewMember,
	PendingAction,
	PendingState,
	YearRecord,
} from './types';

/**
 * 台帳（Durable Object）の呼び出し面。
 *
 * 操作層はこの型だけに依存する。RPC の型づけを GuildAgent クラスから直接引くと
 * DurableObjectStub の都合に引きずられるので、境界をここで切っておく。
 */
export type GuildAgentApi = {
	listMembers(filter?: { status?: string; grade?: number }): Promise<MemberView[]>;
	getMember(discordId: string): Promise<MemberView | null>;
	getMemberDetail(discordId: string): Promise<MemberDetail | null>;
	upsertMember(input: NewMember): Promise<MemberView>;
	setMemberStatus(discordId: string, status: Member['status']): Promise<MemberView | null>;
	setMemberGrade(discordId: string, grade: number | null): Promise<MemberView | null>;

	getSettings(): Promise<GuildSettings>;
	setSetting(key: string, value: string): Promise<GuildSettings>;
	/** 学年 -> ロールの対応を設定する。別の学年が同じロールを使っていれば書かずに conflictGrade を返す。 */
	setGradeRole(grade: number, roleId: string): Promise<GradeRoleSetResult>;
	/** 学年 -> ロールの対応を消す。 */
	clearGradeRole(grade: number): Promise<GuildSettings>;

	/** 台帳と実際のロールを突き合わせ、差分をロールキューに積む。積んだ件数を返す。 */
	syncMemberRoles(discordId: string): Promise<{ queued: number }>;
	/** 全員のロール再同期をキューに積む（突き合わせは alarm が1人ずつ行う）。 */
	enqueueRoleResync(): Promise<{ enqueued: number }>;
	/** キューの状態（管理者向けの可視化用）。`resyncing` / `resyncFailed` は再同期キューの人数。 */
	roleQueueStatus(): Promise<{ queued: number; done: number; failed: number; resyncing: number; resyncFailed: number }>;
	/** キューのジョブ（管理者向け。新しい順）。 */
	listRoleJobs(input?: { states?: RoleQueueState[]; limit?: number }): Promise<RoleJobView[]>;

	/** モーダル送信の使い捨てトークンを受け付ける。2回目以降は false。 */

	/** 登録のリセットで消えるものの件数（実行前の確認用）。 */
	resetStats(discordId: string): Promise<ResetCounts>;
	/** 台帳から登録を丸ごと消す（入部フローのやり直し用）。 */
	resetMember(discordId: string): Promise<ResetCounts>;
	/** 指定したロールを外すジョブを積む（リセット時の学年ロール外し）。 */
	queueRoleRemovals(discordId: string, roleIds: readonly string[]): Promise<{ queued: number }>;

	/** 4月の進級確認（DM）。 */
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
	applyPromotionGrade(discordId: string, fiscalYear: number, grade: number, note: string | null): Promise<MemberView | null>;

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
	listPending(state?: string): Promise<PendingAction[]>;
	/** その人の入部申請の承認待ち（新しい順、状態を問わず）。 */
	listApplyPending(discordId: string): Promise<PendingAction[]>;
	/** 入部申請の承認待ちを原子的に作る（開いている申請や既存部員があれば作らない）。 */
	createApplyPending(input: {
		user: string;
		actionId: string;
		input: Record<string, unknown>;
		fields?: PendingField[];
		summary: string;
		requestedBy: string;
	}): Promise<{ created: true; pending: PendingAction } | { created: false; reason: 'open' | 'member'; pending?: PendingAction }>;
	resolvePending(id: string, state: PendingState, resolvedBy: string): Promise<PendingAction | null>;

	recordAudit(entry: AuditEntry): Promise<void>;
	listAudit(limit?: number): Promise<{ at: number; actorId: string; action: string; target: string | null }[]>;
};
