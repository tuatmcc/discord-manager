export const MemberStatus = {
	Pending: 'pending',
	Active: 'active',
	Left: 'left',
} as const;

export type MemberStatus = (typeof MemberStatus)[keyof typeof MemberStatus];

export type Member = {
	discordId: string;
	displayName: string;
	/** 本名。LLM / MCP に渡すときは既定でマスクする。 */
	realName: string | null;
	studentId: string | null;
	grade: number | null;
	status: MemberStatus;
	joinedAt: number | null;
	approvedAt: number | null;
	consentAt: number | null;
	source: string | null;
	updatedAt: number;
};

export type NewMember = {
	discordId: string;
	displayName: string;
	realName?: string | null;
	studentId?: string | null;
	grade?: number | null;
	status?: MemberStatus;
	joinedAt?: number | null;
	consentAt?: number | null;
	source?: string | null;
};

export const PendingState = {
	Open: 'open',
	Approved: 'approved',
	Denied: 'denied',
	Expired: 'expired',
} as const;

export type PendingState = (typeof PendingState)[keyof typeof PendingState];

export type PendingAction = {
	id: string;
	actionId: string;
	input: Record<string, unknown>;
	summary: string;
	requestedBy: string;
	requestedAt: number;
	expiresAt: number;
	state: PendingState;
	resolvedBy: string | null;
	resolvedAt: number | null;
};

export type AuditEntry = {
	actorId: string;
	action: string;
	target?: string | null;
	detail?: Record<string, unknown> | null;
};
