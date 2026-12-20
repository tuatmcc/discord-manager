import { describe, expect, it } from 'vitest';
import { parseDashboardSearch } from './dashboard-search';

describe('parseDashboardSearch', () => {
	it('member とその他のクエリを保持する', () => {
		expect(parseDashboardSearch({ tab: 'overview', member: '123', login: 'error' })).toEqual({
			tab: 'overview',
			member: '123',
			login: 'error',
		});
		expect(parseDashboardSearch({ tab: 'members', member: '123' })).toEqual({ tab: 'members', member: '123' });
		expect(parseDashboardSearch({})).toEqual({});
	});

	it('空・不正な member は落とす', () => {
		expect(parseDashboardSearch({ member: '' })).toEqual({});
		expect(parseDashboardSearch({ member: 123 })).toEqual({});
	});
});
