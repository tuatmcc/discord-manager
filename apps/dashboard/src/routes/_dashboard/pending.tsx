import { createFileRoute } from '@tanstack/react-router';
import { AdminRoute } from '../../app/admin-route';
import { PendingPage } from '../../app/pending-page';

export const Route = createFileRoute('/_dashboard/pending')({ component: PendingRoute });

function PendingRoute() {
	return (
		<AdminRoute>
			<PendingPage />
		</AdminRoute>
	);
}
