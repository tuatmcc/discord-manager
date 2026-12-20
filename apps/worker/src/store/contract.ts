import type { RoleJobView, RoleOp, RoleQueueState } from '../domain/role-job';
import type { RoleDriftBlocker } from '../domain/role-sync';
import type { GuildRoleCatalog } from '../domain/role-catalog';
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

export type GradeRoleUpdate = { settings: Settings; conflictGrade: number | null };
/** `enqueued` は、対応を変えたことで再同期の対象になった部員数。 */
export type GradeRoleSetResult = GradeRoleUpdate & { enqueued: number };
export type GradeRoleClearResult = { settings: Settings; enqueued: number };

export type ResetCounts = {
	profileFields: number;
	yearRecords: number;
	pending: number;
	promotionTargets: number;
	queuedRoles: number;
};

export type MemberSyncResult = {
	/** Discord への在籍を確認した部員数。 */
	checked: number;
	left: number;
	reactivated: number;
	/** 学年ロールの再同期キューに新たに追加した部員数。 */
	enqueued: number;
};

/** 学年ロールの差分をその場で反映した結果。 */
export type MemberRoleApplyResult = {
	blocker: RoleDriftBlocker | 'not-in-guild' | null;
	added: string[];
	removed: string[];
	/** 失敗して再試行キューに積んだ操作の件数。 */
	queued: number;
	error: string | null;
};

/** 学年ロールの差分を同期キューに積んだ結果。`blocker` があるときは同期していない。 */
export type MemberRoleSyncResult = {
	queued: number;
	blocker: RoleDriftBlocker | 'not-in-guild' | 'unavailable' | null;
	/** `unavailable` のときの詳細。バックグラウンド再同期の再試行理由に使う。 */
	error?: string;
};

export type MemberStore = {
	listMembers(filter?: { status?: MemberStatus; grade?: number }): Promise<Member[]>;
	listDashboardMembers(filter?: {
		status?: MemberStatus;
		grade?: number;
	}): Promise<(Member & { fullName: string | null; department: string | null })[]>;
	getMember(discordId: string): Promise<Member | null>;
	getMemberDetail(discordId: string): Promise<MemberDetail | null>;
	upsertMember(input: NewMember): Promise<Member>;
	setMemberGrade(discordId: string, grade: number | null): Promise<Member | null>;
	/**
	 * Discord との同期を1つの操作としてまとめたもの。
	 * 在籍（mirrored）を登録情報へ反映し、在籍者の学年ロール再同期をキューに積む。
	 * `discordId` を省くと全員、指定すると1人だけを対象にする。
	 * 全員同期が成功したときだけ、最後に成功した時刻と `source` を記録する（1人同期では更新しない）。
	 * `source` を省くと手動同期として扱う。
	 */
	syncMembers(discordId?: string, source?: SyncSource): Promise<MemberSyncResult>;
	getSyncState(): Promise<SyncStateView>;
};

export type SettingsStore = {
	getSettings(): Promise<Settings>;
	setGradeRole(grade: number, roleId: string): Promise<GradeRoleSetResult>;
	clearGradeRole(grade: number): Promise<GradeRoleClearResult>;
	setApprovalChannel(channelId: string | null): Promise<Settings>;
	setAutoRollover(enabled: boolean): Promise<Settings>;
};

/**
 * 学年ロールの投影。owned な設定と observed な Discord のロールを突き合わせ、
 * 差分だけを outbox に積む。実際のロールは保存しない。
 */
export type RoleSyncStore = {
	syncMemberRoles(discordId: string): Promise<MemberRoleSyncResult>;
	/** 1人分の学年ロールの差分をその場で付与・解除し、結果を返す。失敗のうち一時的なものはキューに積む。 */
	applyMemberRoles(discordId: string): Promise<MemberRoleApplyResult>;
	/** 削除済みロールの対応は変更しない。 */
	enqueueRoleResync(): Promise<{ enqueued: number }>;
	/** `resyncing` / `resyncFailed` は再同期キューの人数。 */
	roleQueueStatus(): Promise<{ queued: number; done: number; failed: number; resyncing: number; resyncFailed: number }>;
	/** 新しい順。`discordId` を指定するとその人だけ。 */
	listRoleJobs(input?: { discordId?: string; states?: RoleQueueState[]; limit?: number }): Promise<RoleJobView[]>;
};

/** 単発のロール付与・解除。desired state は持たず、既存のロールキューに積むだけ。 */
export type RoleManagementStore = {
	/** Discord のロール一覧と bot のロールを短時間キャッシュし、割当可否を返す。 */
	getGuildRoleCatalog(): Promise<GuildRoleCatalog>;
	/** 同じ操作が queued なら false。逆操作の queued は取り消して置き換える。 */
	enqueueRoleOp(input: { discordId: string; roleId: string; op: RoleOp }): Promise<{ queued: boolean }>;
};

/** 部員の削除。owned なデータだけを消す。 */
export type MemberResetStore = {
	resetStats(discordId: string): Promise<ResetCounts>;
	resetMember(discordId: string): Promise<ResetCounts>;
	queueRoleRemovals(discordId: string, roleIds: readonly string[]): Promise<{ queued: number }>;
};

export type PromotionStore = {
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
};

/** 承認依頼を通知した Discord メッセージ。決着時に最新状態へ同期する対象。 */
export type PendingApprovalMessage = { channelId: string; messageId: string };

/** 承認待ち。owned。入力スナップショットなので個人情報の扱いに注意する。 */
export type ApprovalStore = {
	createPending(input: {
		actionId: string;
		input: Record<string, unknown>;
		inputSignature?: string | null;
		fields?: PendingField[];
		summary: string;
		requestedBy: string;
		ttlMs?: number;
	}): Promise<PendingAction>;
	getPending(id: string): Promise<PendingAction | null>;
	listPending(state?: PendingState): Promise<PendingActionView[]>;
	/** 入力スナップショットを含む承認待ち。管理者が内容を確認するダッシュボードだけに使う。 */
	listPendingDetails(state?: PendingState): Promise<PendingAction[]>;
	/** 状態を問わず、新しい順。 */
	listApplyPending(discordId: string): Promise<PendingActionView[]>;
	/** 入部申請の承認待ちを原子的に作る（開いている申請や既存部員があれば作らない）。 */
	createApplyPending(input: {
		user: string;
		actionId: string;
		input: Record<string, unknown>;
		inputSignature?: string | null;
		fields?: PendingField[];
		summary: string;
		requestedBy: string;
	}): Promise<{ created: true; pending: PendingAction } | { created: false; reason: 'open' | 'member'; pending?: PendingActionView }>;
	resolvePending(id: string, state: Exclude<PendingState, 'open'>, resolvedBy: string): Promise<boolean>;
	/** 承認依頼を通知したメッセージを記録する。再送で増えた分も含め、全件が同期対象になる。 */
	recordPendingApprovalMessage(pendingId: string, message: PendingApprovalMessage): Promise<void>;
	listPendingApprovalMessages(pendingId: string): Promise<PendingApprovalMessage[]>;
};

export type AuditStore = {
	recordAudit(entry: AuditEntry): Promise<void>;
	listAudit(limit?: number): Promise<{ at: number; actorId: string; action: string; target: string | null }[]>;
};

/**
 * Durable Object の公開 RPC。用途ごとの型を合成したもの。
 *
 * 実装は同期でも Promise でもよい（DO の RPC は呼び出し側で await される）。
 * この型を `Store` に `implements` させることで、契約と実装の乖離をコンパイル時に検出する。
 */
export type StoreApi = Awaitable<
	MemberStore & SettingsStore & RoleSyncStore & RoleManagementStore & MemberResetStore & PromotionStore & ApprovalStore & AuditStore
>;

type Awaitable<T> = {
	[K in keyof T]: T[K] extends (...args: infer Args) => infer Result ? (...args: Args) => Awaited<Result> | Promise<Awaited<Result>> : T[K];
};
