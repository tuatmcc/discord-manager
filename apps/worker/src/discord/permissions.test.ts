import { describe, expect, it } from 'vitest';
import { ADMINISTRATOR, canManageGuild, MANAGE_GUILD } from './permissions';

describe('canManageGuild', () => {
	it.each([
		[ADMINISTRATOR, true],
		[MANAGE_GUILD, true],
		[ADMINISTRATOR | MANAGE_GUILD, true],
		[0n, false],
		[1024n, false],
		[1n << 28n, false],
	] as const)('bigint %s は %s', (permissions, expected) => {
		expect(canManageGuild(permissions)).toBe(expected);
	});

	it('文字列の権限もビットで見る', () => {
		expect(canManageGuild('8')).toBe(true);
		expect(canManageGuild('32')).toBe(true);
		expect(canManageGuild('40')).toBe(true);
		expect(canManageGuild('0')).toBe(false);
		expect(canManageGuild('1024')).toBe(false);
	});

	it('未指定は管理権限なし', () => {
		expect(canManageGuild(undefined)).toBe(false);
		expect(canManageGuild(null)).toBe(false);
	});
});
