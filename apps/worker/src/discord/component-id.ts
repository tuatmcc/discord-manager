export const COMPONENT_ID_PREFIX = 'act';

export function encodeComponentId(actionId: string, arg: string): string {
	return `${COMPONENT_ID_PREFIX}:${actionId}:${arg}`;
}
