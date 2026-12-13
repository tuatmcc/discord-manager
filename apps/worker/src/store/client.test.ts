import { describe, expect, it } from 'vitest';
import { getStore } from './client';

describe('getStore', () => {
	it('固定名の Durable Object を返す', () => {
		const names: string[] = [];
		const store = { id: 'stub' };
		const env = {
			STORE: {
				idFromName: (name: string) => {
					names.push(name);
					return name;
				},
				get: () => store,
			},
		} as unknown as Env;

		expect(getStore(env)).toBe(store);
		expect(names).toEqual(['main']);
	});
});
