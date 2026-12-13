import type { AuthMe } from './api/types';

/**
 * アプリ全体が想定する利用者。画面ごとの期待をここに揃える。
 * 認証・登録状況・Discord の権限が重なる場合は、強い権限の分類を優先する。
 */
export type AudienceId = 'guest' | 'applicant' | 'member' | 'admin';

export type AudienceSpec = {
	label: string;
	/** ダッシュボードで表示するもの。 */
	dashboard: 'landing' | 'no-permission' | 'dashboard';
	/** 入部フォームで可能な操作。either は登録状況に応じて申請と更新の両方。 */
	apply: 'apply' | 'update' | 'either';
};

export const AUDIENCES: Record<AudienceId, AudienceSpec> = {
	guest: { label: '未ログイン', dashboard: 'landing', apply: 'apply' },
	applicant: { label: '入部希望者', dashboard: 'no-permission', apply: 'apply' },
	member: { label: '部員', dashboard: 'no-permission', apply: 'update' },
	admin: { label: '管理者', dashboard: 'dashboard', apply: 'either' },
};

/**
 * ダッシュボードのログイン状態から判定できる利用者。
 * 登録状況までは分からないので、入部希望者と部員は nonAdmin にまとまる。
 */
export type DashboardViewer = { kind: 'guest' } | { kind: 'nonAdmin'; name: string } | { kind: 'admin'; name: string };

/** 認証情報を利用者に分類する。取得前は null。 */
export function viewerOf(auth: AuthMe | undefined): DashboardViewer | null {
	if (auth === undefined) return null;
	if (!auth.authenticated) return { kind: 'guest' };
	const name = auth.user?.name ?? '';
	return auth.user?.canManage === true ? { kind: 'admin', name } : { kind: 'nonAdmin', name };
}

/** ダッシュボードで見せるもの。nonAdmin は入部希望者と部員の両方を含む。 */
export function dashboardViewOf(viewer: DashboardViewer): AudienceSpec['dashboard'] {
	switch (viewer.kind) {
		case 'guest':
			return 'landing';
		case 'nonAdmin':
			return 'no-permission';
		case 'admin':
			return 'dashboard';
	}
}
