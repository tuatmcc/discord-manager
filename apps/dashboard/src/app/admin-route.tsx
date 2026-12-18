import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useLocation } from '@tanstack/react-router';
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { authQuery } from '../api/queries';
import { LoadingView } from '../ui/loading';
import { RequireLoginProvider } from './auth';
import { dashboardScreenOf } from './dashboard-screen';
import { LoginView } from './login-view';

export function AdminRoute({ children }: { children: ReactNode }) {
	const auth = useQuery(authQuery);
	const queryClient = useQueryClient();
	const { pathname, searchStr, hash } = useLocation();
	const loginParams = new URLSearchParams(searchStr);
	loginParams.delete('login');
	loginParams.delete('reason');
	const query = loginParams.toString();
	const next = `${pathname}${query === '' ? '' : `?${query}`}${hash === '' ? '' : `#${hash}`}`;
	const [revokedAt, setRevokedAt] = useState<number | null>(null);
	const requireLogin = useCallback(() => {
		setRevokedAt(Date.now());
		void queryClient.invalidateQueries({ queryKey: authQuery.queryKey });
	}, [queryClient]);

	useEffect(() => {
		if (revokedAt === null || auth.isFetching || auth.dataUpdatedAt <= revokedAt) return;
		if (auth.data?.authenticated === true && auth.data.user?.canManage === true) setRevokedAt(null);
	}, [revokedAt, auth.isFetching, auth.dataUpdatedAt, auth.data]);

	const screen = dashboardScreenOf(auth.data, revokedAt !== null);

	if (screen.kind === 'loading') return <LoadingView />;
	if (screen.kind !== 'dashboard') return <LoginView screen={screen} next={next} />;

	return <RequireLoginProvider requireLogin={requireLogin}>{children}</RequireLoginProvider>;
}
