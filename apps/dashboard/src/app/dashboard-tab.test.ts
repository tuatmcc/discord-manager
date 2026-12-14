import { describe, expect, it } from 'vitest';
import { dashboardTabOf, isDashboardTab, parseDashboardSearch } from './dashboard-tab';

describe('dashboardTabOf', () => {
	it.each(['overview', 'members', 'settings'] as const)('有効なタブ %s をそのまま返す', (tab) => {
		expect(dashboardTabOf(tab)).toBe(tab);
	});

	it.each([undefined, null, '', 'unknown', 1, ['members']])('不正な値 %s は overview に寄せる', (value) => {
		expect(dashboardTabOf(value)).toBe('overview');
	});
});

describe('isDashboardTab', () => {
	it('文字列のタブだけを受け付ける', () => {
		expect(isDashboardTab('members')).toBe(true);
		expect(isDashboardTab('member')).toBe(false);
		expect(isDashboardTab(undefined)).toBe(false);
	});
});

describe('parseDashboardSearch', () => {
	it('tab を検証し、その他のクエリは保持する', () => {
		expect(parseDashboardSearch({ tab: 'settings', login: 'error' })).toEqual({ tab: 'settings', login: 'error' });
		expect(parseDashboardSearch({ tab: 'unknown', reason: 'code' })).toEqual({ tab: 'overview', reason: 'code' });
		expect(parseDashboardSearch({})).toEqual({ tab: 'overview' });
	});
});
