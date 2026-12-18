import { createRouter } from '@tanstack/react-router';
import { overviewViewTransitionTypes } from './app/overview-transition';
import { routeTree } from './routeTree.gen';
import { LoadingView } from './ui/loading';

function parseSearch(search: string): Record<string, string> {
	return Object.fromEntries(new URLSearchParams(search));
}

function stringifySearch(search: Record<string, unknown>): string {
	const params = new URLSearchParams();
	for (const [key, value] of Object.entries(search)) {
		if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
			params.set(key, String(value));
		}
	}
	const query = params.toString();
	return query === '' ? '' : `?${query}`;
}

export const router = createRouter({
	routeTree,
	defaultViewTransition: { types: overviewViewTransitionTypes },
	defaultPreload: 'intent',
	defaultPendingMs: 0,
	defaultPendingComponent: LoadingView,
	parseSearch,
	stringifySearch,
});

declare module '@tanstack/react-router' {
	interface Register {
		router: typeof router;
	}
}
