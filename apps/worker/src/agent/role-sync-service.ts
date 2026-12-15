import type { DiscordRest } from '../discord/rest';
import type { GradeRoleClearResult, GradeRoleSetResult } from '../store/contract';
import { diffGradeRoles, gradeForRoleSync, planRoleSync, type RoleObservation } from '../domain/role-sync';
import type { Database } from './database';
import * as queries from './queries';
import { enqueueResyncJob, enqueueRoleOp, queueRoleDiff } from './role-queue';

export async function syncMemberRoles(params: {
	db: Database;
	rest: DiscordRest;
	discordId: string;
	/** 呼び出し側が持っているロール一覧。省くと削除済みロールを判定できない。 */
	existingRoleIds?: ReadonlySet<string>;
}): Promise<number> {
	const member = queries.getMember(params.db, params.discordId);
	if (!member) return 0;

	let actualRoleIds: string[] = [];
	try {
		const discordMember = await params.rest.getMember(params.discordId);
		actualRoleIds = discordMember.roles;
		queries.setMemberUsername(params.db, params.discordId, discordMember.user.username);
	} catch (error) {
		if ((error as { status?: number }).status === 404) return 0;
		throw error;
	}

	const observation: RoleObservation = { actualRoleIds, existingRoleIds: params.existingRoleIds };
	const drift = diffGradeRoles({
		grade: gradeForRoleSync(member),
		settings: queries.readSettings(params.db),
		observation,
	});
	const plan = planRoleSync(drift);
	return queueRoleDiff(params.db, { discordId: params.discordId, missing: plan.add, unexpected: plan.remove });
}

/** 学年ロール同期の対象は在籍者だけなので、再同期キューにも在籍者だけを積む。 */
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

/** ロール一覧を取得できていなければ、存在確認はしない（外して 404 になるだけ）。 */
function roleExists(roleId: string, existingRoleIds: ReadonlySet<string> | undefined): boolean {
	return existingRoleIds === undefined || existingRoleIds.has(roleId);
}
