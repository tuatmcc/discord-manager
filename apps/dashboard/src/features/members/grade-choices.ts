import type { MemberView } from '../../api';

export const BASE_GRADE_CHOICES: (number | null)[] = [1, 2, 3, 4, 5, 6, 10, null];

export function gradeChoices(all: MemberView[]): (number | null)[] {
	const seen = new Set(BASE_GRADE_CHOICES);
	const extra: number[] = [];
	for (const member of all) {
		if (member.grade !== null && !seen.has(member.grade)) {
			seen.add(member.grade);
			extra.push(member.grade);
		}
	}
	extra.sort((a, b) => a - b);
	return [...BASE_GRADE_CHOICES, ...extra];
}
