import { describe, expect, it } from 'vitest';
import { roleFailureDetail } from './role-failure';

describe('ロール操作の失敗理由', () => {
	it('403 は権限とロール位置の確認を促す', () => {
		const detail = roleFailureDetail(Object.assign(new Error('discord api 403 Missing Permissions'), { status: 403 }));
		expect(detail).toContain('discord api 403 Missing Permissions');
		expect(detail).toContain('ロールの管理');
	});

	it('404 は在籍とロール設定の確認を促す', () => {
		const detail = roleFailureDetail(Object.assign(new Error('discord api 404'), { status: 404 }));
		expect(detail).toContain('discord api 404');
		expect(detail).toContain('Discord と同期');
	});

	it('それ以外の失敗はメッセージをそのまま返す', () => {
		expect(roleFailureDetail(Object.assign(new Error('discord api 500'), { status: 500 }))).toBe('discord api 500');
		expect(roleFailureDetail('boom')).toBe('boom');
	});
});
