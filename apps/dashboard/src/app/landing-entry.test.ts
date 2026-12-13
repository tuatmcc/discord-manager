import { describe, expect, it } from 'vitest';
import type { AuthMe } from '../api/types';
import { adminEntryOf } from './landing-entry';

function signedIn(canManage: boolean): AuthMe {
	return { authenticated: true, user: { id: '1', name: 'hanako', inGuild: true, canManage } };
}

describe('adminEntryOf', () => {
	it('未取得・未ログインならログイン導線', () => {
		expect(adminEntryOf(undefined)).toEqual({ kind: 'login' });
		expect(adminEntryOf({ authenticated: false, user: null })).toEqual({ kind: 'login' });
	});

	it('管理者にはダッシュボードへの導線を出す', () => {
		expect(adminEntryOf(signedIn(true))).toEqual({ kind: 'dashboard', name: 'hanako' });
	});

	it('管理権限が無ければログアウトを促す', () => {
		expect(adminEntryOf(signedIn(false))).toEqual({ kind: 'no-permission', name: 'hanako' });
	});
});
