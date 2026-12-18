import { gradeText, statusText } from '../../format';

export type MemberFilter = { status: string; grade: string };
export type MemberFilterKey = keyof MemberFilter;

export interface MemberFilterChip {
	key: MemberFilterKey;
	label: string;
	value: string;
}

export function activeMemberFilters(filter: MemberFilter): MemberFilterChip[] {
	const chips: MemberFilterChip[] = [];
	if (filter.status !== '') {
		chips.push({ key: 'status', label: '状態', value: statusText(filter.status) });
	}
	if (filter.grade !== '') {
		const grade = filter.grade === 'null' ? null : Number(filter.grade);
		if (!Number.isNaN(grade)) chips.push({ key: 'grade', label: '学年', value: gradeText(grade) });
	}
	return chips;
}

export function clearMemberFilter(filter: MemberFilter, key: MemberFilterKey): MemberFilter {
	return { ...filter, [key]: '' };
}
