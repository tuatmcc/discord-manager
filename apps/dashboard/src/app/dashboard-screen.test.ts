import { describe, expect, it } from 'vitest';
import type { AuthMe } from '../api/types';
import { dashboardScreenOf } from './dashboard-screen';

/** 想定ユーザーはテスト側のフィクスチャとして、軸（参加・権限）の組み合わせで定義する。 */
function signedIn(inGuild: boolean | null, canManage: boolean): AuthMe {
	return { authenticated: true, user: { id: '1', name: 'hanako', inGuild, canManage } };
}

const personas = {
	guest: { authenticated: false, user: null },
	outsider: signedIn(false, false),
	unverified: signedIn(null, false),
	member: signedIn(true, false),
	admin: signedIn(true, true),
	adminWithoutGuild: signedIn(false, true),
} satisfies Record<string, AuthMe>;

describe('dashboardScreenOf', () => {
	it('取得前は loading、revoked はそれより優先して landing', () => {
		expect(dashboardScreenOf(undefined, false)).toEqual({ kind: 'loading' });
		expect(dashboardScreenOf(undefined, true)).toEqual({ kind: 'landing' });
		expect(dashboardScreenOf(personas.admin, true)).toEqual({ kind: 'landing' });
	});

	it('想定ユーザーごとの画面', () => {
		expect(dashboardScreenOf(personas.guest, false)).toEqual({ kind: 'landing' });
		expect(dashboardScreenOf(personas.outsider, false)).toEqual({ kind: 'join-required', name: 'hanako' });
		expect(dashboardScreenOf(personas.member, false)).toEqual({ kind: 'no-permission', name: 'hanako' });
		expect(dashboardScreenOf(personas.admin, false)).toEqual({ kind: 'dashboard', name: 'hanako' });
	});

	it('参加を確認できない場合は入部フォームへ回せる画面にする', () => {
		expect(dashboardScreenOf(personas.unverified, false)).toEqual({ kind: 'no-permission', name: 'hanako' });
	});

	it('管理権限は参加状態より優先する', () => {
		expect(dashboardScreenOf(personas.adminWithoutGuild, false)).toEqual({ kind: 'dashboard', name: 'hanako' });
	});

	it('認証済みでも user がなければ名前なしで no-permission', () => {
		expect(dashboardScreenOf({ authenticated: true, user: null }, false)).toEqual({ kind: 'no-permission', name: '' });
	});

	// 軸を手で数えず、直積で全組み合わせを検証する。
	const inGuilds = [true, false, null] as const;
	const canManages = [true, false] as const;
	const combinations = inGuilds.flatMap((inGuild) =>
		canManages.map((canManage) => ({
			label: `inGuild=${String(inGuild)} canManage=${String(canManage)}`,
			auth: signedIn(inGuild, canManage),
			kind: canManage ? 'dashboard' : inGuild === false ? 'join-required' : 'no-permission',
		})),
	);

	it.each(combinations)('$label の画面は $kind', ({ auth, kind }) => {
		expect(dashboardScreenOf(auth, false).kind).toBe(kind);
	});
});
