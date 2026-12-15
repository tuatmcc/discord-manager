import { createFileRoute } from '@tanstack/react-router';
import { AdminRoute } from '../app/admin-route';
import { OverviewPage } from '../app/overview-page';

export const Route = createFileRoute('/overview')({ component: OverviewRoute });

function OverviewRoute() {
	return (
		<AdminRoute>
			<OverviewPage />
		</AdminRoute>
	);
}
