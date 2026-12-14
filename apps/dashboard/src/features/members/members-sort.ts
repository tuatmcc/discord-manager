import type { MemberView } from '../../api';

export type MemberSortKey = 'name' | 'grade' | 'status' | 'date';
export type MemberSortDirection = 'asc' | 'desc';
export type MemberSort = { key: MemberSortKey; direction: MemberSortDirection };

export const DEFAULT_MEMBER_SORT: MemberSort = { key: 'grade', direction: 'asc' };

const STATUS_ORDER: Record<string, number> = { pending: 0, active: 1, left: 2 };

/** 同じ列を押したら方向を反転し、別の列を押したら昇順で始める。 */
export function nextMemberSort(current: MemberSort, key: MemberSortKey): MemberSort {
	if (current.key === key) return { key, direction: current.direction === 'asc' ? 'desc' : 'asc' };
	return { key, direction: 'asc' };
}

function memberDate(member: MemberView): number | null {
	return member.approvedAt ?? member.joinedAt;
}

function compareName(a: MemberView, b: MemberView): number {
	return a.displayName.localeCompare(b.displayName, 'ja') || a.discordId.localeCompare(b.discordId);
}

/** 方向は主キーにだけ効かせ、null（学年不明・日付なし）は常に末尾に寄せる。 */
function compareNullable(a: number | null, b: number | null, direction: MemberSortDirection): number {
	if (a === null && b === null) return 0;
	if (a === null) return 1;
	if (b === null) return -1;
	return (a - b) * (direction === 'asc' ? 1 : -1);
}

export function sortMembers(members: MemberView[], sort: MemberSort): MemberView[] {
	const factor = sort.direction === 'asc' ? 1 : -1;
	return [...members].sort((a, b) => {
		if (sort.key === 'name') return compareName(a, b) * factor;
		if (sort.key === 'grade') return compareNullable(a.grade, b.grade, sort.direction) || compareName(a, b);
		if (sort.key === 'status') {
			const order = (STATUS_ORDER[a.status] ?? 99) - (STATUS_ORDER[b.status] ?? 99);
			return order * factor || compareName(a, b);
		}
		return compareNullable(memberDate(a), memberDate(b), sort.direction) || compareName(a, b);
	});
}
