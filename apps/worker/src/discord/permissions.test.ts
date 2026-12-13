import { describe, expect, it } from 'vitest';
import { ADMINISTRATOR, canManageGuild, MANAGE_GUILD, memberPermissionBits } from './permissions';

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

describe('memberPermissionBits', () => {
	const roles = [
		{ id: 'everyone', permissions: '0' },
		{ id: 'member', permissions: '1024' },
		{ id: 'manager', permissions: String(MANAGE_GUILD) },
	];

	it('@everyone と割り当てられたロールだけを合成する', () => {
		expect(memberPermissionBits(roles, ['member'], 'everyone')).toBe(1024n);
		expect(memberPermissionBits(roles, ['member', 'manager'], 'everyone')).toBe(1024n | MANAGE_GUILD);
	});

	it('@everyone の権限は全員に効く', () => {
		expect(memberPermissionBits([{ id: 'everyone', permissions: String(ADMINISTRATOR) }], [], 'everyone')).toBe(ADMINISTRATOR);
	});

	it('持っていないロールの権限は含めない', () => {
		expect(memberPermissionBits(roles, [], 'everyone')).toBe(0n);
	});
});
