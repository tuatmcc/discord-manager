export const dashboardTabs = ['overview', 'pending', 'members'] as const;

export type DashboardTab = (typeof dashboardTabs)[number];

export interface DashboardSearch {
	tab: DashboardTab;
	member?: string;
	[key: string]: unknown;
}

export function isDashboardTab(value: unknown): value is DashboardTab {
	return typeof value === 'string' && (dashboardTabs as readonly string[]).includes(value);
}

export function dashboardTabOf(value: unknown): DashboardTab {
	return isDashboardTab(value) ? value : 'overview';
}

export function parseDashboardSearch(search: Record<string, unknown>): DashboardSearch {
	const parsed: DashboardSearch = { ...search, tab: dashboardTabOf(search.tab) };
	if (parsed.tab !== 'members' || typeof parsed.member !== 'string' || parsed.member === '') delete parsed.member;
	return parsed;
}
