import { createFileRoute } from '@tanstack/react-router';
import { DashboardRoute } from '../app/dashboard-route';
import { parseDashboardSearch } from '../app/dashboard-tab';

export const Route = createFileRoute('/dashboard')({
	validateSearch: parseDashboardSearch,
	component: DashboardRoute,
});
