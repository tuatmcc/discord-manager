import { describe, expect, it } from 'vitest';
import type { AuthMe } from './api/types';
import { AUDIENCES, dashboardViewOf, viewerOf } from './audience';

function auth(authenticated: boolean, user: AuthMe['user']): AuthMe {
	return { authenticated, user };
}

const outsider = { id: '1', name: 'hanako', inGuild: false, canManage: false };
const unknownGuild = { id: '2', name: 'taro', inGuild: null, canManage: false };
const member = { id: '3', name: 'jiro', inGuild: true, canManage: false };
const admin = { id: '4', name: 'ojii3', inGuild: true, canManage: true };

describe('想定ユーザー', () => {
	it('5分類すべてに表示名と画面の期待がある', () => {
		expect(Object.keys(AUDIENCES)).toEqual(['guest', 'outsider', 'applicant', 'member', 'admin']);
		for (const spec of Object.values(AUDIENCES)) {
			expect(spec.label).not.toBe('');
		}
	});

	it('入部希望者と部員はダッシュボードでは区別しない', () => {
		expect(AUDIENCES.applicant.dashboard).toBe(AUDIENCES.member.dashboard);
	});

	it('ダッシュボードを使えるのは管理者だけ', () => {
		expect(AUDIENCES.guest.dashboard).toBe('landing');
		expect(AUDIENCES.outsider.dashboard).toBe('no-permission');
		expect(AUDIENCES.applicant.dashboard).toBe('no-permission');
		expect(AUDIENCES.member.dashboard).toBe('no-permission');
		expect(AUDIENCES.admin.dashboard).toBe('dashboard');
	});

	it('入部フォームの操作は分類ごとに決まる', () => {
		expect(AUDIENCES.guest.apply).toBe('apply');
		expect(AUDIENCES.outsider.apply).toBe('join');
		expect(AUDIENCES.applicant.apply).toBe('apply');
		expect(AUDIENCES.member.apply).toBe('update');
		expect(AUDIENCES.admin.apply).toBe('either');
	});
});

describe('viewerOf', () => {
	it('取得前は null', () => {
		expect(viewerOf(undefined)).toBeNull();
	});

	it('未ログインは guest', () => {
		expect(viewerOf(auth(false, null))).toEqual({ kind: 'guest' });
	});

	it('サーバー未参加は outsider', () => {
		expect(viewerOf(auth(true, outsider))).toEqual({ kind: 'outsider', name: 'hanako' });
	});

	it('参加を確認できない場合は nonAdmin として入部フォームへ回す', () => {
		expect(viewerOf(auth(true, unknownGuild))).toEqual({ kind: 'nonAdmin', name: 'taro' });
	});

	it('サーバー参加済みで管理権限がなければ nonAdmin', () => {
		expect(viewerOf(auth(true, member))).toEqual({ kind: 'nonAdmin', name: 'jiro' });
	});

	it('管理権限のあるログインは admin', () => {
		expect(viewerOf(auth(true, admin))).toEqual({ kind: 'admin', name: 'ojii3' });
	});

	it('認証済みでも user がなければ nonAdmin として扱う', () => {
		expect(viewerOf(auth(true, null))).toEqual({ kind: 'nonAdmin', name: '' });
	});
});

describe('dashboardViewOf', () => {
	it('想定ユーザーの期待と一致する', () => {
		expect(dashboardViewOf({ kind: 'guest' })).toBe(AUDIENCES.guest.dashboard);
		expect(dashboardViewOf({ kind: 'outsider', name: 'hanako' })).toBe(AUDIENCES.outsider.dashboard);
		expect(dashboardViewOf({ kind: 'nonAdmin', name: 'jiro' })).toBe(AUDIENCES.member.dashboard);
		expect(dashboardViewOf({ kind: 'admin', name: 'ojii3' })).toBe(AUDIENCES.admin.dashboard);
	});
});
