export const dashboardTabs = ['overview', 'members', 'settings'] as const;

export type DashboardTab = (typeof dashboardTabs)[number];

export interface DashboardSearch {
	tab: DashboardTab;
	[key: string]: unknown;
}

export function isDashboardTab(value: unknown): value is DashboardTab {
	return typeof value === 'string' && (dashboardTabs as readonly string[]).includes(value);
}

export function dashboardTabOf(value: unknown): DashboardTab {
	return isDashboardTab(value) ? value : 'overview';
}

export function parseDashboardSearch(search: Record<string, unknown>): DashboardSearch {
	return { ...search, tab: dashboardTabOf(search.tab) };
}
