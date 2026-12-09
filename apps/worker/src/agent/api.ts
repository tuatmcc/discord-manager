import type { ResetCounts } from './ledger';
import type {
	ApplyDraft,
	ApplyDraftStatus,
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
	countByGrade(): Promise<{ grade: number | null; count: number }[]>;

	getSettings(): Promise<GuildSettings>;
	setSetting(key: string, value: string): Promise<GuildSettings>;
	/** 学年 -> ロールの対応を設定する。 */
	setGradeRole(grade: number, roleId: string): Promise<GuildSettings>;
	/** 学年 -> ロールの対応を消す。 */
	clearGradeRole(grade: number): Promise<GuildSettings>;

	/** 台帳と実際のロールを突き合わせ、差分をロールキューに積む。積んだ件数を返す。 */
	syncMemberRoles(discordId: string): Promise<{ queued: number }>;
	/** キューの状態（管理者向けの可視化用）。 */
	roleQueueStatus(): Promise<{ queued: number; done: number; failed: number }>;

	/** モーダル送信の使い捨てトークンを受け付ける。2回目以降は false。 */
	claimModalToken(token: string, ttlMs: number): Promise<boolean>;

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
		| { ok: true; gradeFrom: number; gradeTo: number; status: 'active' | 'left'; note: string | null }
		| { ok: false; reason: 'closed' | 'deadline' | 'answered' | 'not-target' | 'unknown-grade' | 'invalid' }
	>;
	correctPromotion(
		fiscalYear: number,
		discordId: string,
		grade: number,
	): Promise<
		| { ok: true; gradeFrom: number; gradeTo: number }
		| { ok: false; reason: 'closed' | 'deadline' | 'answered' | 'not-target' | 'unknown-grade' | 'invalid' }
	>;
	applyPromotionGrade(discordId: string, fiscalYear: number, grade: number, note: string | null): Promise<MemberView | null>;

	/** 複数ステップの入部申請の下書き。 */
	saveApplyDraft(input: { id: string; discordId: string; data: Record<string, unknown>; ttlMs: number }): Promise<void>;
	getApplyDraft(id: string): Promise<ApplyDraft | null>;
	deleteApplyDraft(id: string): Promise<void>;
	setApplyDraftStatus(id: string, status: ApplyDraftStatus): Promise<void>;
	/** 新しい申請を始めた人に合わせて、古い下書きを無効にする。 */
	supersedeApplyDrafts(discordId: string, keepId: string): Promise<number>;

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
	resolvePending(id: string, state: PendingState, resolvedBy: string): Promise<PendingAction | null>;

	recordAudit(entry: AuditEntry): Promise<void>;
	listAudit(limit?: number): Promise<{ at: number; actorId: string; action: string; target: string | null }[]>;
};
