import type { DiscordRest } from '../discord/rest';
import type { GradeRoleClearResult, GradeRoleSetResult } from '../guild-store/contract';
import { diffGradeRoles, type RoleObservation } from '../domain/role-sync';
import type { Database } from './database';
import * as queries from './queries';
import { enqueueResyncJob, enqueueRoleOp, queueRoleDiff } from './role-queue';

/**
 * 学年ロールのデータフロー。
 *
 * owned な設定（学年・対応表）から期待値を計算し、observed な
 * Discord のロールと突き合わせて、差分だけを outbox に積む。Discord の状態は保存しない。
 */

/** 1人分の実ロールを読み、期待との差分をキューに積む。積んだ件数を返す。 */
export async function syncMemberRoles(params: {
	db: Database;
	guildId: string;
	rest: DiscordRest;
	discordId: string;
	/** 呼び出し側が持っているロール一覧。省くと削除済みロールを判定できない。 */
	existingRoleIds?: ReadonlySet<string>;
}): Promise<number> {
	const member = queries.getMember(params.db, params.discordId);
	if (!member) return 0;

	let actualRoleIds: string[] = [];
	try {
		const discordMember = await params.rest.getMember(params.guildId, params.discordId);
		actualRoleIds = discordMember.roles;
		queries.setMemberUsername(params.db, params.discordId, discordMember.user.username);
	} catch (error) {
		if ((error as { status?: number }).status === 404) return 0;
		throw error;
	}

	const observation: RoleObservation = { actualRoleIds, existingRoleIds: params.existingRoleIds };
	const drift = diffGradeRoles({
		grade: member.status === 'active' ? member.grade : null,
		settings: queries.readSettings(params.db),
		observation,
	});
	return queueRoleDiff(params.db, { discordId: params.discordId, missing: drift.missing, unexpected: drift.unexpected });
}

/** 全メンバーを再同期キューに積む。積んだ件数を返す。 */
export function enqueueAllResync(db: Database): number {
	let enqueued = 0;
	for (const member of queries.listMembers(db)) {
		if (enqueueResyncJob(db, member.discordId)) enqueued += 1;
	}
	return enqueued;
}

/** 指定学年の在籍者を再同期キューに積む。既に待ちの部員も数える。 */
export function enqueueResyncForGrade(db: Database, grade: number): number {
	let enqueued = 0;
	for (const member of queries.listMembers(db, { status: 'active' })) {
		if (member.grade !== grade) continue;
		enqueueResyncJob(db, member.discordId);
		enqueued += 1;
	}
	return enqueued;
}

/** 対応を保存し、その学年の部員を再同期する。ロールを変えたら旧ロールの解除も積む。 */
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

/** 対応を削除し、その学年の部員を再同期する。 */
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

/** 対応から外したロールを、その学年の在籍者から外す。 */
function queueRemovalsForGrade(db: Database, grade: number, roleId: string): void {
	for (const member of queries.listMembers(db, { status: 'active', grade })) {
		enqueueRoleOp(db, { discordId: member.discordId, roleId, op: 'remove' });
	}
}

/** ロール一覧を取得できていなければ、存在確認はしない（外して 404 になるだけ）。 */
function roleExists(roleId: string, existingRoleIds: ReadonlySet<string> | undefined): boolean {
	return existingRoleIds === undefined || existingRoleIds.has(roleId);
}
