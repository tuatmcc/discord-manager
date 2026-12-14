import type { AuthMe } from '../api/types';

export type DashboardScreen =
	| { kind: 'loading' }
	| { kind: 'login' }
	| { kind: 'join-required'; name: string }
	| { kind: 'no-permission'; name: string }
	| { kind: 'dashboard'; name: string };

export type LoginScreen = Extract<DashboardScreen, { kind: 'login' | 'join-required' | 'no-permission' }>;

export function dashboardScreenOf(auth: AuthMe | undefined, revoked: boolean): DashboardScreen {
	if (revoked) return { kind: 'login' };
	if (auth === undefined) return { kind: 'loading' };
	if (!auth.authenticated) return { kind: 'login' };

	const name = auth.user?.name ?? '';
	if (auth.user?.canManage === true) return { kind: 'dashboard', name };
	if (auth.user?.inGuild === false) return { kind: 'join-required', name };
	return { kind: 'no-permission', name };
}
