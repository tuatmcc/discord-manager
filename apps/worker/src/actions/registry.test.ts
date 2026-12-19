import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import type { ActionId } from '../domain/action-ids';
import { actionCatalog, actionInputSchema, actionInputSignature, defineAction, isPendingExecutable } from './registry';

function action(id: string, input: z.ZodTypeAny) {
	return defineAction({
		id: id as ActionId,
		description: 'test',
		permission: 'member',
		input,
		async run() {
			return { kind: 'reply' as const, components: [] };
		},
	});
}

describe('defineAction', () => {
	it('同じ id の二重登録を防ぐ', () => {
		const definition = action('test.duplicate', z.object({}));
		expect(() => defineAction(definition)).toThrow(/duplicate action id/);
	});
});

describe('actionInputSignature', () => {
	it('同じ定義では安定し、$schema を含めない', () => {
		const definition = action('test.signatureStable', z.object({ user: z.string() }));
		const signature = actionInputSignature(definition);
		expect(actionInputSignature(definition)).toBe(signature);
		expect(signature).not.toContain('$schema');
	});

	it('入力の形が変われば指紋も変わる', () => {
		const before = action('test.signatureBefore', z.object({ user: z.string() }));
		const after = action('test.signatureAfter', z.object({ user: z.string(), note: z.string().optional() }));
		expect(actionInputSignature(before)).not.toBe(actionInputSignature(after));
	});

	it('制約だけの変更は指紋を変えない', () => {
		const loose = action('test.signatureLoose', z.object({ user: z.string() }));
		const strict = action('test.signatureStrict', z.object({ user: z.string().min(5) }));
		expect(actionInputSignature(loose)).toBe(actionInputSignature(strict));
	});
});

describe('actionInputSchema / actionCatalog', () => {
	it('フィールドの説明（.describe()）を保持した JSON Schema を作る', () => {
		const definition = defineAction({
			id: 'test.described' as ActionId,
			description: '説明付き',
			guidance: '長い説明',
			permission: 'admin',
			surfaces: { mcp: true },
			input: z.object({ user: z.string().describe('対象のユーザー ID') }),
			async run() {
				return { kind: 'reply' as const, components: [] };
			},
		});

		const schema = actionInputSchema(definition) as { properties?: Record<string, { description?: string }> };
		expect(schema.properties?.user?.description).toBe('対象のユーザー ID');

		const entry = actionCatalog().find((candidate) => candidate.id === 'test.described');
		expect(entry).toMatchObject({
			description: '説明付き',
			guidance: '長い説明',
			permission: 'admin',
			surfaces: { discord: false, mcp: true },
			internal: false,
			readOnly: false,
			destructive: false,
		});
	});
});

describe('isPendingExecutable', () => {
	const definition = action('test.pendingExecutable', z.object({ user: z.string() }));
	const signature = actionInputSignature(definition);

	it('署名が一致し、入力が読めるときだけ実行できる', () => {
		expect(isPendingExecutable({ actionId: definition.id, input: { user: 'u' }, inputSignature: signature })).toBe(true);
	});

	it('署名が変わっていれば、入力が読めても実行できない', () => {
		expect(isPendingExecutable({ actionId: definition.id, input: { user: 'u' }, inputSignature: 'old' })).toBe(false);
	});

	it('署名が無い古い申請は、入力が読めるかで判定する', () => {
		expect(isPendingExecutable({ actionId: definition.id, input: { user: 'u' }, inputSignature: null })).toBe(true);
		expect(isPendingExecutable({ actionId: definition.id, input: {}, inputSignature: null })).toBe(false);
	});

	it('action が無ければ実行できない', () => {
		expect(isPendingExecutable({ actionId: 'test.missingAction', input: {}, inputSignature: null })).toBe(false);
	});
});
