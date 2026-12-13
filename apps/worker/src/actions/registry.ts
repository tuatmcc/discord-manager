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
 * 入力スキーマの指紋。承認待ちを作った時点の形式を残し、承認時にずれを検出する。
 * 実装の変更ではなく、入力の形（キー・型・制約）だけを見る。
 */
export function actionInputSignature(action: AnyActionDefinition): string {
	return JSON.stringify(z.toJSONSchema(action.input, { io: 'input', unrepresentable: 'any' }));
}

export function actionInputSignatureOf(actionId: string): string {
	const action = getAction(actionId);
	if (!action) throw new Error(`action not registered: ${actionId}`);
	return actionInputSignature(action);
}

export function listActions(): { id: string; description: string; permission: 'member' | 'admin'; llm: boolean }[] {
	return [...registry.values()].map(({ id, description, permission, llm }) => ({ id, description, permission, llm: llm === true }));
}
