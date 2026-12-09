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
	member: {
		user: { id: 'u', username: 'okazu', discriminator: '0', avatar: null, global_name: 'OKAZU' },
		roles: [],
		permissions: '0',
	},
	app_permissions: '0',
	locale: 'ja',
	entitlements: [],
	authorizing_integration_owners: {},
	attachment_size_limit: 26214400,
} as const;

/** 実際に Discord が送ってくる形（data.options[0].options に値が入る）をそのまま再現する。 */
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
	it('サブコマンドの options（1段深い）から値を読む', () => {
		// /member register user:@x display_name:OKAZU enrolled_year:2024 full_name:岡図 activate:true
		const resolved = resolveInteraction(
			command('member', [
				{
					type: 1,
					name: 'register',
					options: [
						{ type: 6, name: 'user', value: '111111111111111111' },
						{ type: 3, name: 'display_name', value: 'OKAZU' },
						{ type: 4, name: 'enrolled_year', value: 2024 },
						{ type: 3, name: 'full_name', value: '岡図' },
						{ type: 5, name: 'activate', value: true },
					],
				},
			]),
		);
		expect(resolved).toEqual({
			kind: 'action',
			actionId: 'member.register',
			input: {
				user: '111111111111111111',
				display_name: 'OKAZU',
				enrolled_year: 2024,
				full_name: '岡図',
				activate: true,
			},
		});
	});

	it('サブコマンドグループはさらに1段深い（/member roles set grade:3 role:@…）', () => {
		const resolved = resolveInteraction(
			command('member', [
				{
					type: 2,
					name: 'roles',
					options: [
						{
							type: 1,
							name: 'set',
							options: [
								{ type: 4, name: 'grade', value: 3 },
								{ type: 8, name: 'role', value: '333333333333333333' },
							],
						},
					],
				},
			]),
		);
		expect(resolved).toEqual({
			kind: 'action',
			actionId: 'member.roles.set',
			input: { grade: 3, role: '333333333333333333' },
		});
	});

	it('オプション無しのサブコマンドは input が空', () => {
		expect(resolveInteraction(command('member', [{ type: 1, name: 'whoami', options: [] }]))).toEqual({
			kind: 'action',
			actionId: 'member.whoami',
			input: {},
		});
	});

	it('サブコマンドが無ければコマンド名がそのまま action id', () => {
		expect(resolveInteraction(command('member'))).toEqual({ kind: 'action', actionId: 'member', input: {} });
	});

	it('承認ボタンを pending に解決する', () => {
		expect(resolveInteraction(component(encodeComponentId('pending.approve', 'pa_123')))).toEqual({
			kind: 'pending',
			verb: 'approve',
			pendingId: 'pa_123',
		});
	});

	it('モーダル送信も同じ規則で解決する', () => {
		expect(resolveInteraction(modal(encodeComponentId('member.register', 'pa_1')))).toEqual({
			kind: 'action',
			actionId: 'member.register',
			input: { id: 'pa_1' },
		});
	});

	it('custom_id の actionId より後ろのコロンは arg としてまとめる', () => {
		expect(resolveInteraction(modal(encodeComponentId('member.register.submit', 'user:123:nonce:1')))).toEqual({
			kind: 'action',
			actionId: 'member.register.submit',
			input: { id: 'user:123:nonce:1' },
		});
	});

	it('未知の custom_id は落とす', () => {
		expect(() => resolveInteraction(component('unknown'))).toThrow(/未知の custom_id/);
	});
});
