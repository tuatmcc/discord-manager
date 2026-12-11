/** ボタン等の custom_id は `act:<actionId>:<arg>`。パラメータ本体は台帳側に持たせる。 */
export const COMPONENT_ID_PREFIX = 'act';

export function encodeComponentId(actionId: string, arg: string): string {
	return `${COMPONENT_ID_PREFIX}:${actionId}:${arg}`;
}
