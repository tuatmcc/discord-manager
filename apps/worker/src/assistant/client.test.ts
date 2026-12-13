import { describe, expect, it } from 'vitest';
import { assistantName, parseAssistantName } from './client';

const ACTOR_ID = '111111111111111111';

describe('assistantName / parseAssistantName', () => {
	it('assistant:<actorId> を往復し、actor を名前から決める', () => {
		const name = assistantName(ACTOR_ID);

		expect(name).toBe(`assistant:${ACTOR_ID}`);
		expect(parseAssistantName(name)).toEqual({
			actor: { id: ACTOR_ID, name: ACTOR_ID, isAdmin: true },
		});
		expect(parseAssistantName(assistantName('token'))).toEqual({
			actor: { id: 'token', name: 'token', isAdmin: true },
		});
	});

	it('actor が別なら別の DO 名になる', () => {
		expect(assistantName(ACTOR_ID)).not.toBe(assistantName('222222222222222222'));
	});

	it('assistant:<actorId> 以外は受け付けない', () => {
		for (const name of [
			undefined,
			'',
			ACTOR_ID,
			'assistant:',
			`assistant:${ACTOR_ID}:extra`,
			'assistant:actor with space',
			`other:${ACTOR_ID}`,
			`ASSISTANT:${ACTOR_ID}`,
		]) {
			expect(parseAssistantName(name), String(name)).toBeNull();
		}
	});
});
