export const OB_OG_GRADE = 10;

export const GRADE_OPTIONS = [
	{ label: '学部1年', value: '1' },
	{ label: '学部2年', value: '2' },
	{ label: '学部3年', value: '3' },
	{ label: '学部4年', value: '4' },
	{ label: '修士1年', value: '5' },
	{ label: '修士2年', value: '6' },
	{ label: 'OB・OG', value: String(OB_OG_GRADE) },
];

const GRADE_LABELS = new Map(GRADE_OPTIONS.map((option) => [Number(option.value), option.label]));

export function isAssignableGrade(grade: number): boolean {
	return GRADE_LABELS.has(grade);
}

/** 保存済みの学年として扱える値。旧データの掃除のため、割り当てない番号も含む。 */
export function isStoredGrade(grade: number): boolean {
	return Number.isInteger(grade) && grade >= 1 && grade <= 99;
}

export function gradeLabel(grade: number): string {
	const label = GRADE_LABELS.get(grade);
	if (label === undefined) throw new Error(`学年 ${grade} は使用できません（1〜6 と ${OB_OG_GRADE} のみ使用できます）`);
	return label;
}

export function storedGradeLabel(grade: number): string {
	return GRADE_LABELS.get(grade) ?? `${grade}年`;
}

export function assertAssignableGrade(grade: number): number {
	if (!isAssignableGrade(grade)) throw new Error(`学年 ${grade} は使用できません（学部1〜4・修士1〜2・OB・OG から選んでください）`);
	return grade;
}
