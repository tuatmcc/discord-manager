import type { DiscordRest } from '../discord/rest';
import type { GradeRoleClearResult, GradeRoleSetResult, MemberRoleApplyResult, MemberRoleSyncResult } from '../store/contract';
import { diffGradeRoles, gradeForRoleSync, planRoleSync, type RoleObservation } from '../domain/role-sync';
import type { Database } from './database';
import * as queries from './queries';
import { roleFailureDetail } from '../discord/role-failure';
import { enqueueResyncJob, enqueueRoleOp, queueRoleDiff } from './role-queue';

export async function syncMemberRoles(params: {
	db: Database;
	rest: DiscordRest;
	discordId: string;
	/** 呼び出し側が持っているロール一覧。省くと削除済みロールを判定できない。 */
	existingRoleIds?: ReadonlySet<string>;
}): Promise<MemberRoleSyncResult> {
	const member = queries.getMember(params.db, params.discordId);
	if (!member) return { queued: 0, blocker: null };

	let actualRoleIds: string[] = [];
	try {
		const discordMember = await params.rest.getMember(params.discordId);
		actualRoleIds = discordMember.roles;
		queries.setMemberDiscordProfile(params.db, params.discordId, {
			username: discordMember.user.username,
			avatar: discordMember.user.avatar ?? null,
		});
	} catch (error) {
		if ((error as { status?: number }).status === 404) return { queued: 0, blocker: 'not-in-guild' };
		throw error;
	}

	const observation: RoleObservation = { actualRoleIds, existingRoleIds: params.existingRoleIds };
	const drift = diffGradeRoles({
		grade: gradeForRoleSync(member),
		settings: queries.readSettings(params.db),
		observation,
	});
	if (!drift.evaluable) return { queued: 0, blocker: drift.blocker };
	const plan = planRoleSync(drift);
	const queued = queueRoleDiff(params.db, { discordId: params.discordId, missing: plan.add, unexpected: plan.remove });
	return { queued, blocker: null };
}

/**
 * 1人分の学年ロールをその場で同期する。承認直後の結果表示に実際の付与結果を返すため、
 * 差分の付与・解除はキューを経由せずに実行する。一時的な失敗だけは再試行キューに積む。
 */
export async function applyMemberRoles(params: {
	db: Database;
	rest: DiscordRest;
	discordId: string;
	existingRoleIds?: ReadonlySet<string>;
}): Promise<MemberRoleApplyResult> {
	const member = queries.getMember(params.db, params.discordId);
	if (!member) return { blocker: null, added: [], removed: [], queued: 0, error: null };

	let actualRoleIds: string[];
	try {
		const discordMember = await params.rest.getMember(params.discordId);
		actualRoleIds = discordMember.roles;
		queries.setMemberDiscordProfile(params.db, params.discordId, {
			username: discordMember.user.username,
			avatar: discordMember.user.avatar ?? null,
		});
	} catch (error) {
		if ((error as { status?: number }).status === 404) {
			return { blocker: 'not-in-guild', added: [], removed: [], queued: 0, error: null };
		}
		throw error;
	}

	const drift = diffGradeRoles({
		grade: gradeForRoleSync(member),
		settings: queries.readSettings(params.db),
		observation: { actualRoleIds, existingRoleIds: params.existingRoleIds },
	});
	if (!drift.evaluable) return { blocker: drift.blocker, added: [], removed: [], queued: 0, error: null };

	const plan = planRoleSync(drift);
	const added: string[] = [];
	const removed: string[] = [];
	const retryAdd: string[] = [];
	const retryRemove: string[] = [];
	let error: string | null = null;

	for (const roleId of plan.add) {
		try {
			await params.rest.addMemberRole(params.discordId, roleId);
			added.push(roleId);
		} catch (caught) {
			error ??= roleFailureDetail(caught);
			if ((caught as { status?: number }).status !== 403 && (caught as { status?: number }).status !== 404) retryAdd.push(roleId);
		}
	}
	for (const roleId of plan.remove) {
		try {
			await params.rest.removeMemberRole(params.discordId, roleId);
			removed.push(roleId);
		} catch (caught) {
			error ??= roleFailureDetail(caught);
			if ((caught as { status?: number }).status !== 403 && (caught as { status?: number }).status !== 404) retryRemove.push(roleId);
		}
	}

	const queued =
		retryAdd.length > 0 || retryRemove.length > 0
			? queueRoleDiff(params.db, { discordId: params.discordId, missing: retryAdd, unexpected: retryRemove })
			: 0;
	return { blocker: null, added, removed, queued, error };
}

export function enqueueAllResync(db: Database): number {
	let enqueued = 0;
	for (const member of queries.listMembers(db, { status: 'active' })) {
		if (enqueueResyncJob(db, member.discordId)) enqueued += 1;
	}
	return enqueued;
}

/** 既に待ちの部員も数える。 */
export function enqueueResyncForGrade(db: Database, grade: number): number {
	let enqueued = 0;
	for (const member of queries.listMembers(db, { status: 'active' })) {
		if (member.grade !== grade) continue;
		enqueueResyncJob(db, member.discordId);
		enqueued += 1;
	}
	return enqueued;
}

/** ロールを変えたら旧ロールの解除も積む。 */
export async function setGradeRole(params: {
	db: Database;
	grade: number;
	roleId: string;
	existingRoleIds?: ReadonlySet<string>;
}): Promise<GradeRoleSetResult> {
	const previousRoleId = queries.readSettings(params.db).gradeRoleIds[params.grade] ?? null;
	const result = queries.setGradeRole(params.db, params.grade, params.roleId);
	if (result.conflictGrade !== null) return { ...result, enqueued: 0 };

	const enqueued = enqueueResyncForGrade(params.db, params.grade);
	if (previousRoleId !== null && previousRoleId !== params.roleId && roleExists(previousRoleId, params.existingRoleIds)) {
		queueRemovalsForGrade(params.db, params.grade, previousRoleId);
	}
	return { ...result, enqueued };
}

export async function clearGradeRole(params: {
	db: Database;
	grade: number;
	existingRoleIds?: ReadonlySet<string>;
}): Promise<GradeRoleClearResult> {
	const previousRoleId = queries.readSettings(params.db).gradeRoleIds[params.grade] ?? null;
	queries.clearGradeRole(params.db, params.grade);
	const enqueued = enqueueResyncForGrade(params.db, params.grade);
	if (previousRoleId !== null && roleExists(previousRoleId, params.existingRoleIds)) {
		queueRemovalsForGrade(params.db, params.grade, previousRoleId);
	}
	return { settings: queries.readSettings(params.db), enqueued };
}

function queueRemovalsForGrade(db: Database, grade: number, roleId: string): void {
	for (const member of queries.listMembers(db, { status: 'active', grade })) {
		enqueueRoleOp(db, { discordId: member.discordId, roleId, op: 'remove' });
	}
}

function roleExists(roleId: string, existingRoleIds: ReadonlySet<string> | undefined): boolean {
	return existingRoleIds === undefined || existingRoleIds.has(roleId);
}
