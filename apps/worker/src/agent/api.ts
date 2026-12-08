import type {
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
	setGradeOverride(discordId: string, grade: number | null): Promise<MemberView | null>;
	countByGrade(): Promise<{ grade: number | null; count: number }[]>;

	getSettings(): Promise<GuildSettings>;
	setSetting(key: string, value: string): Promise<GuildSettings>;

	snapshotYear(fiscalYear?: number): Promise<{ fiscalYear: number; count: number }>;
	listYearRecords(fiscalYear: number): Promise<YearRecord[]>;

	createPending(input: {
		actionId: string;
		input: Record<string, unknown>;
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
