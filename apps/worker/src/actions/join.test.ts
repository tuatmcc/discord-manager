import { describe, expect, it, vi } from 'vitest';
import type { GuildAgentApi } from '../agent/api';
import type { DiscordRest } from '../discord/rest';
import type { ActionContext } from './types';
import { memberSubmit } from './join';

function context() {
	const getMember = vi.fn(async () => null);
	const ledger = { getMember } as unknown as GuildAgentApi;
	const ctx: ActionContext = {
		env: {} as Env,
		guildId: 'g',
		actor: { id: '111111111111111111', name: 'okazu', isAdmin: false },
		ledger,
		rest: {} as DiscordRest,
		approval: null,
	};
	return ctx;
}

describe('member.submit', () => {
	it('承認後にモーダルではなく register.execute を走らせる', async () => {
		const result = await memberSubmit.run(context(), {
			display_name: 'OKAZU',
			enrolled_year: 2024,
			consent: 'はい',
		});
		expect(result.kind).toBe('pending');
		if (result.kind !== 'pending') throw new Error('pending を期待した');
		expect(result.actionId).toBe('member.register.execute');
		expect(result.input).toMatchObject({ user: '111111111111111111', display_name: 'OKAZU', activate: true });
	});
});
