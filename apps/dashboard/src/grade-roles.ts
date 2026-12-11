/**
 * 学年と Discord ロールの対応を画面で扱う純粋な処理。
 *
 * 保存の可否は worker の action が最終的に判定する。ここは「選べないロールを
 * 選択肢に出さない」「重複をその場で見せる」ための先回りで、真実の源ではない。
 */

import { gradeText } from './format';

/** 画面からロールを割り当てられる学年（台帳が使う 1〜6 と OB・OG の 10）。 */
export const MAPPABLE_GRADES = [1, 2, 3, 4, 5, 6, 10];

export type GradeRoleIds = Record<number, string>;
export type RoleChoice = { id: string; name: string };
export type GradeRoleOption = { value: string; label: string };
export type GradeRoleStatus = { text: string; duplicate: boolean };

/** ロール ID から、そのロールを使っている学年の一覧を作る。空文字は未設定として無視する。 */
export function gradeRoleAssignments(gradeRoleIds: GradeRoleIds): Map<string, number[]> {
	const assignments = new Map<string, number[]>();
	for (const [key, roleId] of Object.entries(gradeRoleIds)) {
		if (roleId === '') continue;
		const grades = assignments.get(roleId);
		if (grades) grades.push(Number(key));
		else assignments.set(roleId, [Number(key)]);
	}
	return assignments;
}

/** そのロールを、指定した学年とは別の学年が使っていればその学年を返す。 */
export function conflictingGrade(assignments: Map<string, number[]>, roleId: string, grade: number): number | null {
	return assignments.get(roleId)?.find((other) => other !== grade) ?? null;
}

/** ロール ID の表示名。ギルドのロール一覧に無ければ ID のまま出す。 */
export function roleLabel(roles: readonly RoleChoice[] | null, roleId: string): string {
	return roles?.find((role) => role.id === roleId)?.name ?? roleId;
}

/** 保存済みの対応の指紋。並び順に依存せず、空文字は無視する。 */
export function gradeRolesSignature(gradeRoleIds: GradeRoleIds): string {
	return Object.entries(gradeRoleIds)
		.filter(([, roleId]) => roleId !== '')
		.sort(([a], [b]) => Number(a) - Number(b))
		.map(([grade, roleId]) => `${grade}:${roleId}`)
		.join(',');
}

/** 対応表に出す学年。基本の学年に、台帳に残った対応の学年を足す。 */
export function gradeRoleRowGrades(gradeRoleIds: GradeRoleIds): number[] {
	const grades = new Set(MAPPABLE_GRADES);
	for (const [key, roleId] of Object.entries(gradeRoleIds)) {
		const grade = Number(key);
		if (roleId !== '' && Number.isInteger(grade) && grade >= 1 && grade <= 99) grades.add(grade);
	}
	return [...grades].sort((a, b) => a - b);
}

/**
 * 学年の選択肢を作る。
 *
 * 別の学年が使っているロールは出さない。ただし、いま選ばれているロールは
 * 重複していても残す（選択肢から消えると、何が保存されているか分からなくなる）。
 */
export function gradeRoleOptions(params: {
	grade: number;
	currentRoleId: string;
	gradeRoleIds: GradeRoleIds;
	roles: readonly RoleChoice[];
}): GradeRoleOption[] {
	const assignments = gradeRoleAssignments(params.gradeRoleIds);
	const options: GradeRoleOption[] = [{ value: '', label: '（未設定）' }];
	const mappable = MAPPABLE_GRADES.includes(params.grade);

	if (mappable) {
		for (const role of params.roles) {
			if (role.id !== params.currentRoleId && conflictingGrade(assignments, role.id, params.grade) !== null) continue;
			options.push({ value: role.id, label: role.name });
		}
	}

	// 消えたロールや、画面から割り当てられない学年の対応も、いまの値として出す。
	if (params.currentRoleId !== '' && (!mappable || !params.roles.some((role) => role.id === params.currentRoleId))) {
		options.push({ value: params.currentRoleId, label: roleLabel(params.roles, params.currentRoleId) });
	}

	return options;
}

/** 対応表の「いまの値」欄。別の学年と同じロールなら重複として見せる。 */
export function gradeRoleStatus(params: {
	grade: number;
	roleId: string;
	gradeRoleIds: GradeRoleIds;
	roles: readonly RoleChoice[] | null;
}): GradeRoleStatus {
	if (params.roleId === '') return { text: '未設定', duplicate: false };

	const duplicate = conflictingGrade(gradeRoleAssignments(params.gradeRoleIds), params.roleId, params.grade);
	if (duplicate === null) return { text: roleLabel(params.roles, params.roleId), duplicate: false };
	return { text: `${roleLabel(params.roles, params.roleId)}（${gradeText(duplicate)} と重複）`, duplicate: true };
}
