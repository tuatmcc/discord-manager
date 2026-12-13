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
	const schema = z.toJSONSchema(action.input, { io: 'input', unrepresentable: 'any' }) as Record<string, unknown>;
	// zod の minor 更新で $schema の URI が変わっても、入力の形が同じなら同じ指紋にする。
	delete schema.$schema;
	return JSON.stringify(schema);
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
