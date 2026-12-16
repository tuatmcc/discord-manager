import { createRouter } from '@tanstack/react-router';
import { overviewViewTransitionTypes } from './app/overview-transition';
import { routeTree } from './routeTree.gen';

export const router = createRouter({ routeTree, defaultViewTransition: { types: overviewViewTransitionTypes } });

declare module '@tanstack/react-router' {
	interface Register {
		router: typeof router;
	}
}
