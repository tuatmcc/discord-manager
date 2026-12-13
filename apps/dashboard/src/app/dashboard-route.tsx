import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Navigate } from '@tanstack/react-router';
import { useCallback, useState } from 'react';
import { authQuery } from '../api/queries';
import { RequireLoginProvider } from './auth';
import { DashboardPage } from './dashboard-page';
import { dashboardScreenOf } from './dashboard-screen';
import { LastUpdated } from './last-updated';
import { LoginView } from './login-view';

export function DashboardRoute() {
	const auth = useQuery(authQuery);
	const queryClient = useQueryClient();
	const [revoked, setRevoked] = useState(false);
	const requireLogin = useCallback(() => {
		setRevoked(true);
		void queryClient.invalidateQueries({ queryKey: authQuery.queryKey });
	}, [queryClient]);
	const screen = dashboardScreenOf(auth.data, revoked);

	if (screen.kind === 'loading') return null;
	if (screen.kind === 'landing') return <Navigate to="/" search={true} replace />;
	if (screen.kind !== 'dashboard') return <LoginView screen={screen} />;

	return (
		<RequireLoginProvider requireLogin={requireLogin}>
			<DashboardPage />
			<LastUpdated />
		</RequireLoginProvider>
	);
}
