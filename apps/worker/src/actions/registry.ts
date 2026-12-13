import { z } from 'zod';
import type { ActionDefinition } from './types';

export type AnyActionDefinition = ActionDefinition<z.ZodTypeAny>;

const registry = new Map<string, AnyActionDefinition>();

export function defineAction<S extends z.ZodTypeAny>(definition: ActionDefinition<S>): ActionDefinition<S> {
	if (registry.has(definition.id)) throw new Error(`duplicate action id: ${definition.id}`);
	registry.set(definition.id, definition as unknown as AnyActionDefinition);
	return definition;
}

export function getAction(id: string): AnyActionDefinition | undefined {
	return registry.get(id);
}

/**
 * 入力スキーマの指紋。承認待ちを作った時点の形を残し、承認時にキーや型のずれを検出する。
 * 制約（pattern / minLength など）は指紋に含めず、承認時の入力検証に任せる。
 */
export function actionInputSignature(action: AnyActionDefinition): string {
	return JSON.stringify(structuralSchema(z.toJSONSchema(action.input, { io: 'input', unrepresentable: 'any' })));
}

const SIGNATURE_KEYS = new Set([
	'type',
	'properties',
	'required',
	'items',
	'enum',
	'const',
	'additionalProperties',
	'propertyNames',
	'anyOf',
	'oneOf',
	'allOf',
]);

/** JSON Schema から、入力の形を決める部分だけを取り出す。 */
function structuralSchema(value: unknown): unknown {
	if (Array.isArray(value)) return value.map(structuralSchema);
	if (typeof value !== 'object' || value === null) return value;

	const result: Record<string, unknown> = {};
	for (const [key, child] of Object.entries(value)) {
		if (key === 'properties' && typeof child === 'object' && child !== null) {
			result.properties = Object.fromEntries(Object.entries(child).map(([name, schema]) => [name, structuralSchema(schema)]));
		} else if (SIGNATURE_KEYS.has(key)) {
			result[key] = structuralSchema(child);
		}
	}
	return result;
}

export function actionInputSignatureOf(actionId: string): string {
	const action = getAction(actionId);
	if (!action) throw new Error(`action not registered: ${actionId}`);
	return actionInputSignature(action);
}

/**
 * 承認待ちを、いまの action 定義で実行できるか。
 * 入力スキーマが変わっていたら、互換に見えても実行しない（作成時の形式に固定する）。
 */
export function isPendingExecutable(pending: { actionId: string; input: Record<string, unknown>; inputSignature: string | null }): boolean {
	const action = getAction(pending.actionId);
	if (!action) return false;
	const signature = pending.inputSignature;
	if (signature !== null && signature !== undefined && signature !== actionInputSignature(action)) return false;
	return action.input.safeParse(pending.input).success;
}

export function listActions(): { id: string; description: string; permission: 'member' | 'admin'; llm: boolean }[] {
	return [...registry.values()].map(({ id, description, permission, llm }) => ({ id, description, permission, llm: llm === true }));
}
