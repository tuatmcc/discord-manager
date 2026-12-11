import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

describe('開発環境のドキュメント', () => {
	it('AI binding があるため cf dev に cf login が要ると書く', () => {
		const doc = readFileSync(fileURLToPath(new URL('../../../docs/dev-environment.md', import.meta.url).href), 'utf8');

		expect(doc).toMatch(/AI[\s\S]*cf login/);
	});
});
