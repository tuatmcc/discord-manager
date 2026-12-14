import { describe, expect, it } from 'vitest';
import type { PendingAction } from '../../api';
import { expiryText, expiryTone, pendingDisplay } from './pending-display';

const NOW = Date.UTC(2026, 11, 14, 4, 30);
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

function pending(overrides: Partial<PendingAction>): PendingAction {
	return {
		id: 'pa_1',
		actionId: 'register.execute',
		fields: [],
		profile: {},
		summary: '申請',
		requestedBy: '883258849254072341',
		requestedAt: NOW,
		expiresAt: NOW + 7 * DAY,
		state: 'open',
		resolvedBy: null,
		resolvedAt: null,
		...overrides,
	};
}

describe('pendingDisplay', () => {
	it('入部申請は種類と表示名をヘッダーに、個人情報は実値で分ける', () => {
		const display = pendingDisplay(
			pending({
				fields: [
					{ label: '申請の種類', value: '入部申請', emphasis: false },
					{ label: '申請者', value: '<@883258849254072341>', emphasis: false },
					{ label: '表示名', value: 'OKAZU', emphasis: false },
					{ label: '学年', value: '学部4年', emphasis: false },
					{ label: '個人情報', value: '本名 / 学籍番号', emphasis: false },
				],
				profile: { full_name: '岡図 太郎', student_id: '1234567' },
				summary: ['入部申請: <@883258849254072341>', '表示名: OKAZU', '学年: 学部4年', '個人情報: 本名 / 学籍番号'].join('\n'),
			}),
		);

		expect(display.kind).toBe('入部申請');
		expect(display.title).toBe('OKAZU');
		expect(display.requester).toBe('@883258849254072341');
		expect(display.fields).toEqual([{ label: '学年', value: '学部4年', emphasis: false }]);
		expect(display.profile).toEqual([
			{ label: '本名', value: '岡図 太郎' },
			{ label: '学籍番号', value: '1234567' },
		]);
		expect(display.notes).toEqual([]);
	});

	it('項目にない承認時の注意は残す', () => {
		const display = pendingDisplay(
			pending({
				actionId: 'member.reset.execute',
				fields: [
					{ label: '対象', value: '<@1>', emphasis: false },
					{ label: '個人情報', value: '9 項目', emphasis: false },
					{ label: '年度履歴', value: '3 件', emphasis: true },
				],
				summary: ['**登録のリセット: <@1>**', '対象: <@1>', '年度履歴: 3 件', '承認すると元に戻せません。'].join('\n'),
			}),
		);

		expect(display.kind).toBeNull();
		expect(display.title).toBe('登録のリセット: @1');
		expect(display.fields).toEqual([
			{ label: '対象', value: '@1', emphasis: false },
			{ label: '個人情報', value: '9 項目', emphasis: false },
			{ label: '年度履歴', value: '3 件', emphasis: true },
		]);
		expect(display.notes).toEqual(['承認すると元に戻せません。']);
	});

	it('項目がない申請は summary をタイトルと本文に分ける', () => {
		const display = pendingDisplay(pending({ summary: '入部申請: <@42>\n承認すると登録します。', requestedBy: 'system' }));

		expect(display.kind).toBeNull();
		expect(display.title).toBe('入部申請: @42');
		expect(display.requester).toBeNull();
		expect(display.fields).toEqual([]);
		expect(display.notes).toEqual(['承認すると登録します。']);
	});
});

describe('expiry', () => {
	it.each([
		[NOW + 7 * DAY, 'normal'],
		[NOW + 2 * DAY, 'soon'],
		[NOW + 6 * HOUR, 'urgent'],
		[NOW, 'expired'],
	] as const)('%i は %s', (expiresAt, tone) => {
		expect(expiryTone(expiresAt, NOW)).toBe(tone);
	});

	it('残り時間を期限の文言にする', () => {
		expect(expiryText(NOW + 3 * DAY, NOW)).toBe('期限まであと3日');
		expect(expiryText(NOW + 2 * HOUR, NOW)).toBe('期限まであと2時間');
		expect(expiryText(NOW - HOUR, NOW)).toBe('期限切れ');
	});
});
