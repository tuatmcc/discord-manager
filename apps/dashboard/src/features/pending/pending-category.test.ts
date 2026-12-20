import { describe, expect, it } from 'vitest';
import type { PendingAction } from '../../api';
import { groupPending, pendingCategory } from './pending-category';

const NOW = Date.UTC(2026, 11, 14, 4, 30);

function pending(overrides: Partial<PendingAction>): PendingAction {
	return {
		id: 'pa_1',
		actionId: 'member.register.execute',
		fields: [],
		profile: {},
		summary: '申請',
		requestedBy: '883258849254072341',
		requestedAt: NOW,
		expiresAt: NOW,
		state: 'open',
		resolvedBy: null,
		resolvedAt: null,
		...overrides,
	};
}

function kindField(value: string): PendingAction['fields'] {
	return [{ label: '申請の種類', value, emphasis: false }];
}

describe('pendingCategory', () => {
	it('入部申請と部員情報の更新申請は同じ actionId でも分ける', () => {
		expect(pendingCategory(pending({ fields: kindField('入部申請') }))).toEqual({
			id: 'join',
			group: 'member',
			label: '入部申請',
		});
		expect(pendingCategory(pending({ fields: kindField('部員情報の更新申請') }))).toEqual({
			id: 'update',
			group: 'member',
			label: '部員情報の更新申請',
		});
	});

	it('申請の種類フィールドが無ければ summary の文言では判定しない', () => {
		expect(pendingCategory(pending({ summary: '部員情報の更新申請: <@1>' })).id).toBe('join');
	});

	it('システム側の承認要求はメンバー申請と別のグループにする', () => {
		expect(pendingCategory(pending({ actionId: 'year.rollover.start', requestedBy: 'system' }))).toEqual({
			id: 'rollover',
			group: 'system',
			label: '一括進級',
		});
		expect(pendingCategory(pending({ actionId: 'member.reset.execute' })).id).toBe('reset');
		expect(pendingCategory(pending({ actionId: 'member.promotion.unreachable', requestedBy: 'system' })).id).toBe('unreachable');
	});

	it('未知の actionId はその他に寄せる', () => {
		expect(pendingCategory(pending({ actionId: 'future.unknown' }))).toEqual({
			id: 'other',
			group: 'system',
			label: 'その他',
		});
	});
});

describe('groupPending', () => {
	it('メンバー申請とシステム側承認要求を分け、件数があるものだけ並べる', () => {
		const groups = groupPending([
			pending({ id: 'rollover', actionId: 'year.rollover.start', requestedBy: 'system' }),
			pending({ id: 'join-1', fields: kindField('入部申請') }),
			pending({ id: 'join-2', fields: kindField('入部申請') }),
			pending({ id: 'update', fields: kindField('部員情報の更新申請') }),
		]);

		expect(groups.map((group) => [group.id, group.label, group.count])).toEqual([
			['member', 'メンバーからの申請', 3],
			['system', 'システム側の承認要求', 1],
		]);
		expect(groups[0]?.categories.map((category) => [category.id, category.items.length])).toEqual([
			['join', 2],
			['update', 1],
		]);
	});

	it('申請がなければ空にする', () => {
		expect(groupPending([])).toEqual([]);
	});
});
