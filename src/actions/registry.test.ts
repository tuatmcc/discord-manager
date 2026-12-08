import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { defineAction } from './registry';

describe('defineAction', () => {
	it('同じ id の二重登録を防ぐ', () => {
		const definition = {
			id: 'test.duplicate',
			description: 'test',
			permission: 'member' as const,
			input: z.object({}),
			async run() {
				return { kind: 'reply' as const, components: [] };
			},
		};
		defineAction(definition);
		expect(() => defineAction(definition)).toThrow(/duplicate action id/);
	});
});
