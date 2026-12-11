import { describe, expect, it } from 'vitest';
import { assistantName, parseAssistantName } from './client';

const GUILD_ID = '967510601578446941';
const ACTOR_ID = '111111111111111111';

describe('assistantName / parseAssistantName', () => {
	it('assistant:<guildId>:<actorId> を往復し、actor を名前から決める', () => {
		const name = assistantName(GUILD_ID, ACTOR_ID);

		expect(name).toBe(`assistant:${GUILD_ID}:${ACTOR_ID}`);
		expect(parseAssistantName(name)).toEqual({
			guildId: GUILD_ID,
			actor: { id: ACTOR_ID, name: ACTOR_ID, isAdmin: true },
		});
		expect(parseAssistantName(assistantName(GUILD_ID, 'token'))).toEqual({
			guildId: GUILD_ID,
			actor: { id: 'token', name: 'token', isAdmin: true },
		});
	});

	it('actor が別なら別の DO 名になる', () => {
		expect(assistantName(GUILD_ID, ACTOR_ID)).not.toBe(assistantName(GUILD_ID, '222222222222222222'));
	});

	it('assistant:<guildId>:<actorId> 以外は受け付けない', () => {
		for (const name of [
			undefined,
			'',
			GUILD_ID,
			`assistant:${GUILD_ID}`,
			`assistant:${GUILD_ID}:`,
			`assistant:${GUILD_ID}:${ACTOR_ID}:extra`,
			`assistant:bad:${ACTOR_ID}`,
			`assistant:${GUILD_ID}:actor with space`,
			`other:${GUILD_ID}:${ACTOR_ID}`,
			`ASSISTANT:${GUILD_ID}:${ACTOR_ID}`,
		]) {
			expect(parseAssistantName(name), String(name)).toBeNull();
		}
	});
});
