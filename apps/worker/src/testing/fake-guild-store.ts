import type { GradeRoleSetResult, GuildStoreApi, ResetCounts } from '../guild-store/contract';
import type {
	AuditEntry,
	GuildSettings,
	Member,
	MemberDetail,
	NewMember,
	PendingAction,
	PendingActionView,
	PendingField,
	PendingState,
	PromotionCampaign,
	PromotionTarget,
	YearRecord,
} from '../domain/types';
import type { RoleJobView } from '../domain/role-job';
import { isPromotionTarget, nextPromotionGrade, promotionNote } from '../domain/promotion';
import { REGISTER_EXECUTE_ACTION_ID } from '../domain/apply';

const EMPTY_COUNTS: ResetCounts = {
	profileFields: 0,
	yearRecords: 0,
	pending: 0,
	promotionTargets: 0,
	queuedRoles: 0,
};

export type SeedMember = {
	id: string;
	name: string;
	grade?: number | null;
	status?: Member['status'];
	profile?: Record<string, string>;
};

export type SeedPending = {
	actionId: string;
	input: Record<string, unknown>;
	summary: string;
	requestedBy: string;
	fields?: PendingField[];
	id?: string;
};

/**
 * ローカルの interaction シミュレーション用の GuildStore。
 *
 * Durable Object の SQLite を置き換えるので、保存則や並行性は検証できない。
 * action / dispatch / Discord REST との配線を見るためのもの。
 */
export class FakeGuildStore implements GuildStoreApi {
	readonly members = new Map<string, Member>();
	readonly profiles = new Map<string, Record<string, string | null>>();
	readonly pending = new Map<string, PendingAction>();
	readonly audits: AuditEntry[] = [];
	readonly yearRecords: YearRecord[] = [];
	readonly campaigns = new Map<number, PromotionCampaign>();
	readonly targets = new Map<string, PromotionTarget>();
	settings: GuildSettings = { fiscalStartMonth: 4, gradeRoleIds: {}, approvalChannelId: null };

	seedMember(seed: SeedMember): Member {
		const now = Date.now();
		const member: Member = {
			discordId: seed.id,
			displayName: seed.name,
			status: seed.status ?? 'active',
			grade: seed.grade ?? null,
			joinedAt: now,
			approvedAt: seed.status === 'pending' ? null : now,
			leftAt: seed.status === 'left' ? now : null,
			consentAt: seed.profile ? now : null,
			source: 'simulate',
			updatedAt: now,
		};
		this.members.set(member.discordId, member);
		if (seed.profile) this.profiles.set(member.discordId, { ...seed.profile });
		return member;
	}

	seedPending(seed: SeedPending): PendingAction {
		const now = Date.now();
		const pending: PendingAction = {
			id: seed.id ?? `pa_${this.pending.size + 1}`,
			actionId: seed.actionId,
			input: seed.input,
			fields: seed.fields ?? [],
			summary: seed.summary,
			requestedBy: seed.requestedBy,
			requestedAt: now,
			expiresAt: now + 7 * 24 * 60 * 60 * 1000,
			state: 'open',
			resolvedBy: null,
			resolvedAt: null,
		};
		this.pending.set(pending.id, pending);
		return pending;
	}

	async listMembers(filter: { status?: string; grade?: number } = {}): Promise<Member[]> {
		return [...this.members.values()].filter(
			(member) =>
				(filter.status === undefined || member.status === filter.status) && (filter.grade === undefined || member.grade === filter.grade),
		);
	}

	async listDashboardMembers(filter: { status?: string; grade?: number } = {}) {
		return (await this.listMembers(filter)).map((member) => {
			const profile = this.profiles.get(member.discordId);
			return { ...member, fullName: profile?.full_name ?? null, department: profile?.department ?? null };
		});
	}

	async getMember(discordId: string): Promise<Member | null> {
		return this.members.get(discordId) ?? null;
	}

	async getMemberDetail(discordId: string): Promise<MemberDetail | null> {
		const member = this.members.get(discordId);
		if (!member) return null;
		return {
			member,
			profile: this.profiles.get(discordId) ?? {},
			history: this.yearRecords.filter((record) => record.discordId === discordId),
		};
	}

	async upsertMember(input: NewMember): Promise<Member> {
		const existing = this.members.get(input.discordId);
		const now = Date.now();
		const status = input.status ?? existing?.status ?? 'pending';
		const member: Member = {
			discordId: input.discordId,
			displayName: input.displayName,
			username: input.username === undefined ? (existing?.username ?? null) : input.username,
			status,
			grade: input.grade === undefined ? (existing?.grade ?? null) : input.grade,
			joinedAt: input.joinedAt === undefined ? (existing?.joinedAt ?? now) : input.joinedAt,
			approvedAt: existing?.approvedAt ?? null,
			leftAt: status === 'active' ? null : status === 'left' ? (existing?.leftAt ?? now) : (existing?.leftAt ?? null),
			consentAt: input.consentAt === undefined ? (existing?.consentAt ?? null) : input.consentAt,
			source: input.source === undefined ? (existing?.source ?? null) : input.source,
			updatedAt: now,
		};
		this.members.set(member.discordId, member);
		if (input.profile) this.profiles.set(member.discordId, { ...input.profile });
		return member;
	}

	async reconcileMembership() {
		return { checked: 0, left: 0, reactivated: 0 };
	}

	async setMemberGrade(discordId: string, grade: number | null): Promise<Member | null> {
		const member = this.members.get(discordId);
		if (!member) return null;
		const next = { ...member, grade, updatedAt: Date.now() };
		this.members.set(discordId, next);
		return next;
	}

	async getSettings(): Promise<GuildSettings> {
		return this.settings;
	}

	async setSetting(key: string, value: string): Promise<GuildSettings> {
		if (key === 'fiscal.start_month') this.settings = { ...this.settings, fiscalStartMonth: Number(value) };
		if (key === 'pending.approval_channel') this.settings = { ...this.settings, approvalChannelId: value };
		return this.settings;
	}

	async setGradeRole(grade: number, roleId: string): Promise<GradeRoleSetResult> {
		this.settings = { ...this.settings, gradeRoleIds: { ...this.settings.gradeRoleIds, [grade]: roleId } };
		return { settings: this.settings, conflictGrade: null };
	}

	async clearGradeRole(grade: number): Promise<GuildSettings> {
		const gradeRoleIds = { ...this.settings.gradeRoleIds };
		delete gradeRoleIds[grade];
		this.settings = { ...this.settings, gradeRoleIds };
		return this.settings;
	}

	async setApprovalChannel(channelId: string | null): Promise<GuildSettings> {
		this.settings = { ...this.settings, approvalChannelId: channelId };
		return this.settings;
	}

	async syncMemberRoles(): Promise<{ queued: number }> {
		return { queued: 0 };
	}

	async enqueueRoleResync(): Promise<{ enqueued: number }> {
		return { enqueued: 0 };
	}

	async roleQueueStatus(): Promise<{ queued: number; done: number; failed: number; resyncing: number; resyncFailed: number }> {
		return { queued: 0, done: 0, failed: 0, resyncing: 0, resyncFailed: 0 };
	}

	async listRoleJobs(): Promise<RoleJobView[]> {
		return [];
	}

	async resetStats(): Promise<ResetCounts> {
		return EMPTY_COUNTS;
	}

	async resetMember(discordId: string): Promise<ResetCounts> {
		this.members.delete(discordId);
		this.profiles.delete(discordId);
		return EMPTY_COUNTS;
	}

	async queueRoleRemovals(): Promise<{ queued: number }> {
		return { queued: 0 };
	}

	async getPromotionCampaign(fiscalYear: number): Promise<PromotionCampaign | null> {
		return this.campaigns.get(fiscalYear) ?? null;
	}

	async getOpenPromotionCampaign(): Promise<PromotionCampaign | null> {
		return [...this.campaigns.values()].find((campaign) => campaign.closedAt === null) ?? null;
	}

	async startPromotionCampaign(
		fiscalYear: number,
		deadlineAt: number,
		origin: string | null,
	): Promise<{ created: boolean; campaign: PromotionCampaign; targets: PromotionTarget[] }> {
		const open = [...this.campaigns.values()].find((campaign) => campaign.closedAt === null);
		if (open) {
			return { created: false, campaign: open, targets: await this.listPromotionTargets(open.fiscalYear) };
		}
		const existing = this.campaigns.get(fiscalYear);
		if (existing) {
			return { created: false, campaign: existing, targets: await this.listPromotionTargets(fiscalYear) };
		}
		const now = Date.now();
		const campaign: PromotionCampaign = { fiscalYear, startedAt: now, deadlineAt, closedAt: null, origin };
		this.campaigns.set(fiscalYear, campaign);
		for (const member of this.members.values()) {
			if (member.status !== 'active' || !isPromotionTarget(member.grade)) continue;
			const gradeFrom = member.grade;
			const gradeTo = nextPromotionGrade(gradeFrom);
			if (gradeTo === null) continue;
			member.grade = gradeTo;
			this.yearRecords.push({
				discordId: member.discordId,
				fiscalYear,
				grade: gradeTo,
				status: member.status,
				note: promotionNote(gradeFrom, gradeTo),
				recordedAt: now,
			});
			this.targets.set(`${fiscalYear}:${member.discordId}`, {
				fiscalYear,
				discordId: member.discordId,
				gradeFrom,
				dmState: 'pending',
				dmError: null,
				answeredAt: now,
				choice: 'auto',
				note: null,
				gradeTo,
			});
		}
		return { created: true, campaign, targets: await this.listPromotionTargets(fiscalYear) };
	}

	async listPromotionTargets(fiscalYear: number): Promise<PromotionTarget[]> {
		return [...this.targets.values()].filter((target) => target.fiscalYear === fiscalYear);
	}

	async markPromotionDm(fiscalYear: number, discordId: string, state: 'sent' | 'failed', error: string | null = null): Promise<void> {
		const target = this.targets.get(`${fiscalYear}:${discordId}`);
		if (target) this.targets.set(`${fiscalYear}:${discordId}`, { ...target, dmState: state, dmError: error });
	}

	async snapshotYear(fiscalYear = new Date().getFullYear()): Promise<{ fiscalYear: number; count: number }> {
		let count = 0;
		for (const member of this.members.values()) {
			if (member.status === 'left') continue;
			this.yearRecords.push({
				discordId: member.discordId,
				fiscalYear,
				grade: member.grade,
				status: member.status,
				note: null,
				recordedAt: Date.now(),
			});
			count += 1;
		}
		return { fiscalYear, count };
	}

	async listYearRecords(fiscalYear: number): Promise<YearRecord[]> {
		return this.yearRecords.filter((record) => record.fiscalYear === fiscalYear);
	}

	async createPending(input: {
		actionId: string;
		input: Record<string, unknown>;
		fields?: PendingField[];
		summary: string;
		requestedBy: string;
		ttlMs?: number;
	}): Promise<PendingAction> {
		const now = Date.now();
		const pending: PendingAction = {
			id: `pa_${this.pending.size + 1}`,
			actionId: input.actionId,
			input: input.input,
			fields: input.fields ?? [],
			summary: input.summary,
			requestedBy: input.requestedBy,
			requestedAt: now,
			expiresAt: now + (input.ttlMs ?? 7 * 24 * 60 * 60 * 1000),
			state: 'open',
			resolvedBy: null,
			resolvedAt: null,
		};
		this.pending.set(pending.id, pending);
		return pending;
	}

	async getPending(id: string): Promise<PendingAction | null> {
		return this.pending.get(id) ?? null;
	}

	async listPending(state = 'open'): Promise<PendingActionView[]> {
		return [...this.pending.values()].filter((pending) => pending.state === state);
	}

	async listApplyPending(discordId: string): Promise<PendingActionView[]> {
		return [...this.pending.values()]
			.filter((pending) => pending.actionId === REGISTER_EXECUTE_ACTION_ID && pending.input.user === discordId)
			.sort((a, b) => b.requestedAt - a.requestedAt);
	}

	async createApplyPending(input: {
		user: string;
		actionId: string;
		input: Record<string, unknown>;
		fields?: PendingField[];
		summary: string;
		requestedBy: string;
	}): Promise<{ created: true; pending: PendingAction } | { created: false; reason: 'open' | 'member'; pending?: PendingActionView }> {
		const open = (await this.listApplyPending(input.user)).find((pending) => pending.state === 'open' && pending.expiresAt > Date.now());
		if (open) return { created: false, reason: 'open', pending: open };
		if ((await this.getMember(input.user))?.status === 'active') return { created: false, reason: 'member' };
		return { created: true, pending: await this.createPending(input) };
	}

	async resolvePending(id: string, state: Exclude<PendingState, 'open'>, resolvedBy: string): Promise<boolean> {
		const pending = this.pending.get(id);
		if (pending?.state !== 'open') return false;
		this.pending.set(id, { ...pending, state, resolvedBy, resolvedAt: Date.now() });
		return true;
	}

	async recordAudit(entry: AuditEntry): Promise<void> {
		this.audits.push(entry);
	}

	async listAudit(limit = 20): Promise<{ at: number; actorId: string; action: string; target: string | null }[]> {
		return this.audits
			.slice(-limit)
			.reverse()
			.map((entry) => ({ at: 0, actorId: entry.actorId, action: entry.action, target: entry.target ?? null }));
	}
}
