import type { z } from 'zod';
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

export function listActions(): { id: string; description: string; permission: 'member' | 'admin'; llm: boolean }[] {
	return [...registry.values()].map(({ id, description, permission, llm }) => ({ id, description, permission, llm: llm === true }));
}
