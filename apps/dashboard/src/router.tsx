import { createRouter } from '@tanstack/react-router';
import { overviewViewTransitionTypes } from './app/overview-transition';
import { routeTree } from './routeTree.gen';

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

export function getRouter() {
	return createRouter({
		routeTree,
		defaultViewTransition: { types: overviewViewTransitionTypes },
		parseSearch,
		stringifySearch,
	});
}

declare module '@tanstack/react-router' {
	interface Register {
		router: ReturnType<typeof getRouter>;
	}
}
