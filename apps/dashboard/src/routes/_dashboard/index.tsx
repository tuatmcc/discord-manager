import { createFileRoute } from '@tanstack/react-router';
import { AdminRoute } from '../../app/admin-route';
import { DashboardPage } from '../../app/dashboard-page';
import { parseDashboardSearch } from '../../app/dashboard-search';

export const Route = createFileRoute('/_dashboard/')({
	validateSearch: parseDashboardSearch,
	component: IndexRoute,
});

function IndexRoute() {
	return (
		<AdminRoute>
			<DashboardPage />
		</AdminRoute>
	);
}
