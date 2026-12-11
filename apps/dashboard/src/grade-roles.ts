import { gradeText } from './format';

/** 画面からロールを割り当てられる学年（登録情報が使う 1〜6 と OB・OG の 10）。 */
export const MAPPABLE_GRADES = [1, 2, 3, 4, 5, 6, 10];

export type GradeRoleIds = Record<number, string>;
export type RoleChoice = { id: string; name: string };
export type GradeRoleOption = { value: string; label: string };
export type GradeRoleStatus = { text: string; duplicate: boolean };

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

export function conflictingGrade(assignments: Map<string, number[]>, roleId: string, grade: number): number | null {
	return assignments.get(roleId)?.find((other) => other !== grade) ?? null;
}

export function roleLabel(roles: readonly RoleChoice[] | null, roleId: string): string {
	return roles?.find((role) => role.id === roleId)?.name ?? roleId;
}

export function gradeRolesSignature(gradeRoleIds: GradeRoleIds): string {
	return Object.entries(gradeRoleIds)
		.filter(([, roleId]) => roleId !== '')
		.sort(([a], [b]) => Number(a) - Number(b))
		.map(([grade, roleId]) => `${grade}:${roleId}`)
		.join(',');
}

export function gradeRoleRowGrades(gradeRoleIds: GradeRoleIds): number[] {
	const grades = new Set(MAPPABLE_GRADES);
	for (const [key, roleId] of Object.entries(gradeRoleIds)) {
		const grade = Number(key);
		if (roleId !== '' && Number.isInteger(grade) && grade >= 1 && grade <= 99) grades.add(grade);
	}
	return [...grades].sort((a, b) => a - b);
}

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

	if (params.currentRoleId !== '' && (!mappable || !params.roles.some((role) => role.id === params.currentRoleId))) {
		options.push({ value: params.currentRoleId, label: roleLabel(params.roles, params.currentRoleId) });
	}

	return options;
}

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
