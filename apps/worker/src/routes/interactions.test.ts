import { describe, expect, it } from 'vitest';
import { InteractionType } from 'discord-api-types/v10';
import type { APIApplicationCommandInteraction } from 'discord-api-types/v10';
import { ADMINISTRATOR, MANAGE_GUILD } from '../discord/permissions';
import type { Reply } from '../actions/types';
import { componentsFor, toActor } from './interactions';

function command(permissions?: string): APIApplicationCommandInteraction {
	return {
		id: '1',
		application_id: '2',
		token: 't',
		version: 1,
		type: InteractionType.ApplicationCommand,
		guild_id: '900000000000000001',
		member: {
			user: { id: 'u1', username: 'okazu', global_name: 'OKAZU' },
			roles: [],
			permissions,
		},
		data: { id: '3', name: 'member', type: 1 },
		app_permissions: '0',
	} as unknown as APIApplicationCommandInteraction;
}

describe('toActor', () => {
	it('MANAGE_GUILD だけでも管理者として扱う', () => {
		expect(toActor(command(String(MANAGE_GUILD)))).toEqual({ id: 'u1', name: 'OKAZU', isAdmin: true });
	});

	it('ADMINISTRATOR も管理者として扱う', () => {
		expect(toActor(command(String(ADMINISTRATOR))).isAdmin).toBe(true);
	});

	it('管理権限のビットが無ければ管理者ではない', () => {
		expect(toActor(command('1024')).isAdmin).toBe(false);
		expect(toActor(command('0')).isAdmin).toBe(false);
	});

	it('権限が載っていなければ管理者ではない', () => {
		expect(toActor(command()).isAdmin).toBe(false);
	});
});

describe('componentsFor', () => {
	it('error はモーダル案内にせず、action の components をそのまま描画する', () => {
		const reply: Reply = { kind: 'error', code: 'invalid', components: [{ type: 10, content: 'ロールが無い。' }] };

		expect(componentsFor(reply)).toEqual(reply.components);
	});

	it('modal はこの経路で開けない旨に落とす', () => {
		const reply: Reply = { kind: 'modal', modal: { custom_id: 'act:test:', title: 'test', components: [] } };

		expect(JSON.stringify(componentsFor(reply))).toContain('モーダルはこの経路では開けません');
	});
});
