import { describe, expect, it } from 'vitest';
import { compactTime, compactTimeAgo } from './format';

describe('compactTime', () => {
	it('1分未満の未来は「まもなく」、過去は「たった今」を返す', () => {
		expect(compactTime(10_000)).toBe('まもなく');
		expect(compactTime(-10_000)).toBe('たった今');
	});

	it('1分以上は単位と前後を付けて返す', () => {
		expect(compactTime(2 * 60_000)).toBe('あと2分');
		expect(compactTime(-2 * 60_000)).toBe('2分前');
	});
});

describe('compactTimeAgo', () => {
	it('経過時間を「〜前」で返す', () => {
		expect(compactTimeAgo(10_000)).toBe('たった今');
		expect(compactTimeAgo(2 * 60_000)).toBe('2分前');
		expect(compactTimeAgo(3 * 60 * 60_000)).toBe('3時間前');
	});

	it('負の経過時間は「たった今」に丸める', () => {
		expect(compactTimeAgo(-10_000)).toBe('たった今');
		expect(compactTimeAgo(-2 * 60_000)).toBe('たった今');
	});
});
