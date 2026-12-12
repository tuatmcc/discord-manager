/** 画面からロールを割り当てられる学年（登録情報が使う 1〜6 と OB・OG の 10）。 */
export const MAPPABLE_GRADES = [1, 2, 3, 4, 5, 6, 10];

export type GradeRoleIds = Record<number, string>;
export type RoleChoice = { id: string; name: string };
export type GradeRoleOption = { value: string; label: string };
export type GradeRoleChange = { grade: number; roleId: string };
export type GradeRoleConflict = { grade: number; roleId: string; otherGrade: number };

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

/** 一覧に無いロールは、削除済みか設定できないロールとして ID を添えて出す。 */
export function roleLabelWithAvailability(roles: readonly RoleChoice[] | null, roleId: string): string {
	if (roles === null) return roleId;
	return roles.find((role) => role.id === roleId)?.name ?? `利用できないロール（${roleId}）`;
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

export function gradeRoleOptions(params: { grade: number; currentRoleId: string; roles: readonly RoleChoice[] }): GradeRoleOption[] {
	const options: GradeRoleOption[] = [{ value: '', label: '（未設定）' }];
	const mappable = MAPPABLE_GRADES.includes(params.grade);

	if (mappable) {
		for (const role of params.roles) {
			options.push({ value: role.id, label: role.name });
		}
	}

	if (params.currentRoleId !== '' && (!mappable || !params.roles.some((role) => role.id === params.currentRoleId))) {
		const known = params.roles.find((role) => role.id === params.currentRoleId);
		options.push({ value: params.currentRoleId, label: known?.name ?? `利用できないロール（${params.currentRoleId}）` });
	}

	return options;
}

/** 未保存の変更を当てた後の対応。 */
export function gradeRoleIdsAfter(gradeRoleIds: GradeRoleIds, changes: readonly GradeRoleChange[]): GradeRoleIds {
	const next = { ...gradeRoleIds };
	for (const { grade, roleId } of changes) {
		if (roleId === '') delete next[grade];
		else next[grade] = roleId;
	}
	return next;
}

/** 変更する学年のどれかが、同じロールを他の学年と共有していればその組を返す。 */
export function gradeRoleChangeConflict(gradeRoleIds: GradeRoleIds, changes: readonly GradeRoleChange[]): GradeRoleConflict | null {
	const assignments = gradeRoleAssignments(gradeRoleIdsAfter(gradeRoleIds, changes));
	for (const { grade, roleId } of changes) {
		if (roleId === '') continue;
		const otherGrade = conflictingGrade(assignments, roleId, grade);
		if (otherGrade !== null) return { grade, roleId, otherGrade };
	}
	return null;
}
