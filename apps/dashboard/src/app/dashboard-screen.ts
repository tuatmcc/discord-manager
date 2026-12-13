import type { AuthMe } from '../api/types';

/**
 * ダッシュボードで見せる画面。認証の事実（AuthMe）だけから導出する。
 * 優先順位は revoked > 管理権限 > サーバー参加。canManage と inGuild は独立した事実なので、食い違うこともある。
 */
export type DashboardScreen =
	| { kind: 'loading' }
	| { kind: 'landing' }
	| { kind: 'join-required'; name: string }
	| { kind: 'no-permission'; name: string }
	| { kind: 'dashboard'; name: string };

export type LoginScreen = Extract<DashboardScreen, { kind: 'landing' | 'join-required' | 'no-permission' }>;

export function dashboardScreenOf(auth: AuthMe | undefined, revoked: boolean): DashboardScreen {
	if (revoked) return { kind: 'landing' };
	if (auth === undefined) return { kind: 'loading' };
	if (!auth.authenticated) return { kind: 'landing' };

	const name = auth.user?.name ?? '';
	if (auth.user?.canManage === true) return { kind: 'dashboard', name };
	if (auth.user?.inGuild === false) return { kind: 'join-required', name };
	return { kind: 'no-permission', name };
}
