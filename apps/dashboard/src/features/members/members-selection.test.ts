import { describe, expect, it } from 'vitest';
import { retainMemberSelection, toggleMemberSelection, toggleVisibleMemberSelection, visibleMemberSelection } from './members-selection';

describe('members-selection', () => {
	it('1人ずつ選択を切り替える', () => {
		const selected = toggleMemberSelection(new Set<string>(), 'a');
		expect([...selected]).toEqual(['a']);
		expect([...toggleMemberSelection(selected, 'b')]).toEqual(['a', 'b']);
		expect([...toggleMemberSelection(selected, 'a')]).toEqual([]);
	});

	it('表示中の選択状態を集計する', () => {
		const selected = new Set(['a', 'hidden']);
		expect(visibleMemberSelection(selected, ['a', 'b'])).toEqual({ count: 1, all: false, some: true });
		expect(visibleMemberSelection(selected, ['a'])).toEqual({ count: 1, all: true, some: true });
		expect(visibleMemberSelection(selected, ['b'])).toEqual({ count: 0, all: false, some: false });
		expect(visibleMemberSelection(selected, [])).toEqual({ count: 0, all: false, some: false });
	});

	it('表示中の全選択・全解除は表示中の人だけを対象にする', () => {
		const selected = new Set(['hidden', 'a']);
		expect([...toggleVisibleMemberSelection(selected, ['a', 'b'])]).toEqual(['hidden', 'a', 'b']);
		expect([...toggleVisibleMemberSelection(new Set(['hidden', 'a', 'b']), ['a', 'b'])]).toEqual(['hidden']);
		expect([...toggleVisibleMemberSelection(new Set(), [])]).toEqual([]);
	});

	it('一覧から消えた人の選択を落とす', () => {
		const selected = new Set(['a', 'b']);
		expect(retainMemberSelection(selected, ['a', 'c'])).toEqual(new Set(['a']));
		expect(retainMemberSelection(selected, ['a', 'b', 'c'])).toBe(selected);
	});
});
