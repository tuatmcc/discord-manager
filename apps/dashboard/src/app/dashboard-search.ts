export interface DashboardSearch {
	member?: string;
	[key: string]: unknown;
}

export function parseDashboardSearch(search: Record<string, unknown>): DashboardSearch {
	const parsed: DashboardSearch = { ...search };
	delete parsed.tab;
	if (typeof parsed.member !== 'string' || parsed.member === '') delete parsed.member;
	return parsed;
}
