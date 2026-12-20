import { describe, expect, it } from 'vitest';
import type { APIRole } from 'discord-api-types/v10';
import { assignableRoles, guildRoleCatalog } from './roles';

function role(overrides: Partial<APIRole> & { id: string }): APIRole {
	return {
		name: overrides.name ?? overrides.id,
		colors: { primary_color: 0, secondary_color: null, tertiary_color: null },
		hoist: false,
		position: 0,
		permissions: '0',
		managed: false,
		flags: 0,
		...overrides,
	} as APIRole;
}

describe('assignableRoles', () => {
	it('@everyone と連携アプリのロールを除く', () => {
		const roles = [
			role({ id: 'g', name: '@everyone' }),
			role({ id: 'r1', name: '学部2年', position: 1 }),
			role({ id: 'r2', name: 'BOT', position: 9, managed: true }),
		];
		expect(assignableRoles(roles, 'g', ['r2']).map((item) => item.id)).toEqual(['r1']);
	});

	it('bot の最高位のロール以上は除く', () => {
		const roles = [
			role({ id: 'bot', name: 'BOT', position: 5, managed: true }),
			role({ id: 'r1', name: '運営', position: 9 }),
			role({ id: 'r2', name: '学部1年', position: 4 }),
			role({ id: 'r3', name: '学部2年', position: 3 }),
		];
		expect(assignableRoles(roles, 'g', ['bot']).map((item) => item.id)).toEqual(['r2', 'r3']);
	});

	it('bot が複数のロールを持っていれば、一番上のロールを基準にする', () => {
		const roles = [
			role({ id: 'bot', name: 'BOT', position: 5, managed: true }),
			role({ id: 'admin', name: '管理者', position: 8 }),
			role({ id: 'r1', name: '学部1年', position: 6 }),
		];
		expect(assignableRoles(roles, 'g', ['bot', 'admin']).map((item) => item.id)).toEqual(['r1']);
	});

	it('bot がロールを持っていなければ、どのロールも出さない', () => {
		const roles = [role({ id: 'r1', name: '学部1年', position: 1 })];
		expect(assignableRoles(roles, 'g', [])).toEqual([]);
	});

	it('Discord と同じ「強い順」（position の降順）に並べる', () => {
		const roles = [
			role({ id: 'bot', name: 'BOT', position: 10, managed: true }),
			role({ id: 'r1', name: '学部1年', position: 1 }),
			role({ id: 'r2', name: '運営', position: 9 }),
			role({ id: 'r3', name: 'OB・OG', position: 4 }),
		];
		expect(assignableRoles(roles, 'g', ['bot']).map((item) => item.name)).toEqual(['運営', 'OB・OG', '学部1年']);
	});

	it('同じ position なら名前で並べる（順序を安定させる）', () => {
		const roles = [
			role({ id: 'bot', name: 'BOT', position: 10, managed: true }),
			role({ id: 'r2', name: 'あ', position: 3 }),
			role({ id: 'r1', name: 'い', position: 3 }),
		];
		expect(assignableRoles(roles, 'g', ['bot']).map((item) => item.name)).toEqual(['あ', 'い']);
	});

	it('画面に必要な項目だけを返す（色は primary_color）', () => {
		const roles = [
			role({ id: 'bot', name: 'BOT', position: 10, managed: true }),
			role({ id: 'r1', name: '学部3年', position: 5, colors: { primary_color: 5_797_746, secondary_color: null, tertiary_color: null } }),
		];
		expect(assignableRoles(roles, 'g', ['bot'])).toEqual([{ id: 'r1', name: '学部3年', color: 5_797_746, position: 5 }]);
	});

	it('渡された配列を並べ替えない', () => {
		const roles = [
			role({ id: 'bot', name: 'BOT', position: 10, managed: true }),
			role({ id: 'r1', position: 1 }),
			role({ id: 'r2', position: 5 }),
		];
		assignableRoles(roles, 'g', ['bot']);
		expect(roles.map((item) => item.id)).toEqual(['bot', 'r1', 'r2']);
	});
});

describe('guildRoleCatalog', () => {
	it('割り当て可能なロールと、割り当てられない理由を分類する', () => {
		const roles = [
			role({ id: 'g', name: '@everyone', position: 0 }),
			role({ id: 'r1', name: '運営', position: 5 }),
			role({ id: 'r2', name: 'BOT', position: 9, managed: true }),
			role({ id: 'r3', name: '管理者', position: 12 }),
			role({ id: 'bot', name: 'BOT', position: 9, managed: true }),
		];

		expect(guildRoleCatalog(roles, 'g', ['bot'])).toEqual({
			assignable: [{ id: 'r1', name: '運営', color: 0, position: 5 }],
			blocked: [
				{ id: 'g', name: '@everyone', reason: 'everyone' },
				{ id: 'r2', name: 'BOT', reason: 'managed' },
				{ id: 'r3', name: '管理者', reason: 'above-bot' },
				{ id: 'bot', name: 'BOT', reason: 'managed' },
			],
			existingRoleIds: ['g', 'r1', 'r2', 'r3', 'bot'],
		});
	});
});
