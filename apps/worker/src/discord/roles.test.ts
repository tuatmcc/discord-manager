import { describe, expect, it } from 'vitest';
import type { APIRole } from 'discord-api-types/v10';
import { assignableRoles } from './roles';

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
			role({ id: 'r1', name: '学部2年' }),
			role({ id: 'r2', name: 'BOT', managed: true }),
		];
		expect(assignableRoles(roles, 'g').map((item) => item.id)).toEqual(['r1']);
	});

	it('Discord と同じ「強い順」（position の降順）に並べる', () => {
		const roles = [
			role({ id: 'r1', name: '学部1年', position: 1 }),
			role({ id: 'r2', name: '運営', position: 9 }),
			role({ id: 'r3', name: 'OB・OG', position: 4 }),
		];
		expect(assignableRoles(roles, 'g').map((item) => item.name)).toEqual(['運営', 'OB・OG', '学部1年']);
	});

	it('同じ position なら名前で並べる（順序を安定させる）', () => {
		const roles = [role({ id: 'r2', name: 'あ', position: 3 }), role({ id: 'r1', name: 'い', position: 3 })];
		expect(assignableRoles(roles, 'g').map((item) => item.name)).toEqual(['あ', 'い']);
	});

	it('画面に必要な項目だけを返す（色は primary_color）', () => {
		const roles = [
			role({ id: 'r1', name: '学部3年', position: 5, colors: { primary_color: 5_797_746, secondary_color: null, tertiary_color: null } }),
		];
		expect(assignableRoles(roles, 'g')).toEqual([{ id: 'r1', name: '学部3年', color: 5_797_746, position: 5 }]);
	});

	it('渡された配列を並べ替えない', () => {
		const roles = [role({ id: 'r1', position: 1 }), role({ id: 'r2', position: 5 })];
		assignableRoles(roles, 'g');
		expect(roles.map((item) => item.id)).toEqual(['r1', 'r2']);
	});
});
