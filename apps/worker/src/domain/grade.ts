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

export function gradeLabel(grade: number): string {
	const label = GRADE_LABELS.get(grade);
	if (label === undefined) throw new Error(`学年 ${grade} は使用できません（1〜6 と ${OB_OG_GRADE} のみ使用できます）`);
	return label;
}

export function assertAssignableGrade(grade: number): number {
	if (!isAssignableGrade(grade)) throw new Error(`学年 ${grade} は使用できません（学部1〜4・修士1〜2・OB・OG から選んでください）`);
	return grade;
}
