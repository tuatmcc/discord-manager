import { createFileRoute } from '@tanstack/react-router';
import { AdminRoute } from '../../app/admin-route';
import { SettingsPage } from '../../app/settings-page';

export const Route = createFileRoute('/_dashboard/settings')({ component: SettingsRoute });

function SettingsRoute() {
	return (
		<AdminRoute>
			<SettingsPage />
		</AdminRoute>
	);
}
