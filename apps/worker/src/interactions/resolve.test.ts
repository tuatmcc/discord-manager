import { describe, expect, it } from 'vitest';
import { InteractionType } from 'discord-api-types/v10';
import type { APIApplicationCommandInteraction, APIMessageComponentInteraction, APIModalSubmitInteraction } from 'discord-api-types/v10';
import { encodeComponentId, resolveInteraction } from './resolve';

const base = {
	id: '1',
	application_id: '2',
	token: 't',
	version: 1,
	guild_id: 'g',
	member: { user: { id: 'u', username: 'okazu', discriminator: '0', avatar: null, global_name: 'OKAZU' }, roles: [], permissions: '0' },
	app_permissions: '0',
	locale: 'ja',
	entitlements: [],
	authorizing_integration_owners: {},
	attachment_size_limit: 26214400,
} as const;

function command(name: string, options?: unknown[]): APIApplicationCommandInteraction {
	return {
		...base,
		type: InteractionType.ApplicationCommand,
		data: { id: '3', name, type: 1, ...(options ? { options } : {}) },
	} as unknown as APIApplicationCommandInteraction;
}

function component(customId: string): APIMessageComponentInteraction {
	return {
		...base,
		type: InteractionType.MessageComponent,
		channel_id: 'c',
		message: { id: 'm' },
		data: { custom_id: customId, component_type: 2 },
	} as unknown as APIMessageComponentInteraction;
}

function modal(customId: string): APIModalSubmitInteraction {
	return {
		...base,
		type: InteractionType.ModalSubmit,
		data: { custom_id: customId, components: [] },
	} as unknown as APIModalSubmitInteraction;
}

describe('resolveInteraction', () => {
	it('サブコマンドを action id に変換する', () => {
		const resolved = resolveInteraction(command('member', [{ type: 1, name: 'whoami', options: [] }]));
		expect(resolved).toEqual({ kind: 'action', actionId: 'member.whoami', input: {} });
	});

	it('オプション値を input に平坦化する', () => {
		const resolved = resolveInteraction(command('member', [{ type: 1, name: 'list', options: [{ type: 4, name: 'grade', value: 2 }] }]));
		expect(resolved).toEqual({ kind: 'action', actionId: 'member.list', input: { grade: 2 } });
	});

	it('サブコマンドがない場合はコマンド名がそのまま action id', () => {
		const resolved = resolveInteraction(command('member'));
		expect(resolved).toEqual({ kind: 'action', actionId: 'member', input: {} });
	});

	it('承認ボタンを pending に解決する', () => {
		const resolved = resolveInteraction(component(encodeComponentId('pending.approve', 'pa_123')));
		expect(resolved).toEqual({ kind: 'pending', verb: 'approve', pendingId: 'pa_123' });
	});

	it('モーダル送信も同じ規則で解決する', () => {
		const resolved = resolveInteraction(modal(encodeComponentId('member.register', 'pa_1')));
		expect(resolved).toEqual({ kind: 'action', actionId: 'member.register', input: { id: 'pa_1' } });
	});

	it('未知の custom_id は落とす', () => {
		expect(() => resolveInteraction(component('unknown'))).toThrow(/未知の custom_id/);
	});
});
