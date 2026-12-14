import { describe, expect, it } from 'vitest';
import type { MemberView } from '../../api';
import { nextMemberSort, sortMembers, type MemberSort } from './members-sort';

function member(overrides: Partial<MemberView>): MemberView {
	return {
		discordId: '1',
		displayName: '名前',
		username: null,
		status: 'active',
		grade: null,
		joinedAt: null,
		approvedAt: null,
		leftAt: null,
		consentAt: null,
		source: null,
		updatedAt: 0,
		fullName: null,
		department: null,
		...overrides,
	};
}

const members = [
	member({ discordId: 'c', displayName: 'Carol', grade: null, status: 'left', joinedAt: 300 }),
	member({ discordId: 'b', displayName: 'Bob', grade: 2, status: 'pending', approvedAt: 200 }),
	member({ discordId: 'a', displayName: 'Alice', grade: 1, status: 'active', approvedAt: 100 }),
];

describe('sortMembers', () => {
	it('学年昇順では学年不明を末尾にし、同点は名前順にする', () => {
		expect(sortMembers(members, { key: 'grade', direction: 'asc' }).map((m) => m.discordId)).toEqual(['a', 'b', 'c']);
	});

	it('学年降順でも学年不明は末尾に残る', () => {
		expect(sortMembers(members, { key: 'grade', direction: 'desc' }).map((m) => m.discordId)).toEqual(['b', 'a', 'c']);
	});

	it('名前・状態・日付の順に並べる', () => {
		expect(sortMembers(members, { key: 'name', direction: 'asc' }).map((m) => m.discordId)).toEqual(['a', 'b', 'c']);
		expect(sortMembers(members, { key: 'status', direction: 'asc' }).map((m) => m.discordId)).toEqual(['b', 'a', 'c']);
		expect(sortMembers(members, { key: 'date', direction: 'asc' }).map((m) => m.discordId)).toEqual(['a', 'b', 'c']);
		expect(sortMembers(members, { key: 'date', direction: 'desc' }).map((m) => m.discordId)).toEqual(['c', 'b', 'a']);
	});

	it('元の配列を書き換えない', () => {
		const sort: MemberSort = { key: 'name', direction: 'desc' };
		sortMembers(members, sort);
		expect(members.map((m) => m.discordId)).toEqual(['c', 'b', 'a']);
	});
});

describe('nextMemberSort', () => {
	it('同列は方向を反転し、別列は昇順になる', () => {
		expect(nextMemberSort({ key: 'grade', direction: 'asc' }, 'grade')).toEqual({ key: 'grade', direction: 'desc' });
		expect(nextMemberSort({ key: 'grade', direction: 'desc' }, 'name')).toEqual({ key: 'name', direction: 'asc' });
	});
});
