import { describe, expect, it } from 'vitest';
import { guildAgentName, isGuildId, parseGuildAgentName } from './client';

const id = '123456789012345678';

describe('guildAgentName / parseGuildAgentName', () => {
	it('guild:<id> を往復する', () => {
		expect(guildAgentName(id)).toBe(`guild:${id}`);
		expect(parseGuildAgentName(guildAgentName(id))).toBe(id);
		expect(parseGuildAgentName('guild:12345678901234567')).toBe('12345678901234567');
		expect(parseGuildAgentName('guild:12345678901234567890')).toBe('12345678901234567890');
	});

	it('guild:<17-20桁> 以外は受け付けない', () => {
		for (const name of [
			undefined,
			'',
			id,
			`guild:${id}x`,
			'guild:1234567890123456',
			'guild:123456789012345678901',
			'guild:',
			'guild: 123456789012345678',
			`other:${id}`,
			`GUILD:${id}`,
		]) {
			expect(parseGuildAgentName(name)).toBeNull();
		}
	});
});

describe('isGuildId', () => {
	it('17-20桁の数字だけを受け付ける', () => {
		expect(isGuildId('12345678901234567')).toBe(true);
		expect(isGuildId(id)).toBe(true);
		expect(isGuildId('12345678901234567890')).toBe(true);
	});

	it('前置・短い・長い・非数字は受け付けない', () => {
		for (const value of ['', '1234567890123456', '123456789012345678901', `guild:${id}`, `${id}x`, 'not-a-guild']) {
			expect(isGuildId(value)).toBe(false);
		}
	});
});
