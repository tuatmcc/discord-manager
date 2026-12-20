import { z } from 'zod';
import { jsonSchemaSignature } from '../domain/schema-signature';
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

export function listActions(): AnyActionDefinition[] {
	return [...registry.values()];
}

/** 説明（`.describe()`）を保持した JSON Schema。カタログ API と MCP inputSchema の正。 */
export function actionInputSchema(action: AnyActionDefinition): Record<string, unknown> {
	return z.toJSONSchema(action.input, { io: 'input', unrepresentable: 'any' }) as Record<string, unknown>;
}

export type ActionCatalogEntry = {
	id: string;
	description: string;
	guidance: string | null;
	permission: 'member' | 'admin';
	surfaces: { discord: boolean; mcp: boolean };
	internal: boolean;
	readOnly: boolean;
	destructive: boolean;
	idempotent: boolean;
	inputSchema: Record<string, unknown>;
};

/** 全 action の公開用カタログ。API と MCP はこれを正として配布する。 */
export function actionCatalog(): ActionCatalogEntry[] {
	return listActions().map((action) => ({
		id: action.id,
		description: action.description,
		guidance: action.guidance ?? null,
		permission: action.permission,
		surfaces: { discord: action.surfaces?.discord === true, mcp: action.surfaces?.mcp === true },
		internal: action.internal === true,
		readOnly: action.readOnly === true,
		destructive: action.destructive === true,
		idempotent: action.idempotent === true,
		inputSchema: actionInputSchema(action),
	}));
}

export function actionInputSignature(action: ActionDefinition<z.ZodTypeAny>): string {
	return jsonSchemaSignature(z.toJSONSchema(action.input, { io: 'input', unrepresentable: 'any' }));
}

export function actionInputSignatureOf(actionId: string): string {
	const action = getAction(actionId);
	if (!action) throw new Error(`action not registered: ${actionId}`);
	return actionInputSignature(action);
}

export function isPendingExecutable(pending: { actionId: string; input: Record<string, unknown>; inputSignature: string }): boolean {
	const action = getAction(pending.actionId);
	if (!action) return false;
	if (pending.inputSignature !== actionInputSignature(action)) return false;
	return action.input.safeParse(pending.input).success;
}
