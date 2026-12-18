import { describe, expect, it } from 'vitest';
import { activeMemberFilters, clearMemberFilter, type MemberFilter } from './members-filter';

describe('activeMemberFilters', () => {
	it('適用中の条件だけをチップにする', () => {
		const empty: MemberFilter = { status: '', grade: '' };
		expect(activeMemberFilters(empty)).toEqual([]);
		expect(activeMemberFilters({ status: 'active', grade: '' })).toEqual([{ key: 'status', label: '状態', value: '在籍' }]);
		expect(activeMemberFilters({ status: '', grade: 'null' })).toEqual([{ key: 'grade', label: '学年', value: '学年不明' }]);
		expect(activeMemberFilters({ status: 'pending', grade: '2' })).toEqual([
			{ key: 'status', label: '状態', value: '承認待ち' },
			{ key: 'grade', label: '学年', value: '学部2年' },
		]);
	});

	it('不正な学年指定はチップにしない', () => {
		expect(activeMemberFilters({ status: '', grade: 'abc' })).toEqual([]);
	});
});

describe('clearMemberFilter', () => {
	it('指定した条件だけを解除する', () => {
		const filter: MemberFilter = { status: 'pending', grade: '2' };
		expect(clearMemberFilter(filter, 'status')).toEqual({ status: '', grade: '2' });
		expect(clearMemberFilter(filter, 'grade')).toEqual({ status: 'pending', grade: '' });
		expect(filter).toEqual({ status: 'pending', grade: '2' });
	});
});
