import { describe, expect, it } from 'vitest';
import { InteractionType } from 'discord-api-types/v10';
import type { APIApplicationCommandInteraction } from 'discord-api-types/v10';
import { ADMINISTRATOR, MANAGE_GUILD } from '../discord/permissions';
import { toActor } from './interactions';

function command(permissions?: string): APIApplicationCommandInteraction {
	return {
		id: '1',
		application_id: '2',
		token: 't',
		version: 1,
		type: InteractionType.ApplicationCommand,
		guild_id: '967510601578446941',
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
