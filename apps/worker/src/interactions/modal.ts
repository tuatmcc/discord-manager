import { ComponentType } from 'discord-api-types/v10';
import type { APIModalSubmitInteraction } from 'discord-api-types/v10';

/** モーダルの入れ子（Action Row / Label など）を素直に歩くための最小の型。 */
type ModalNode = {
	type?: number;
	custom_id?: string;
	value?: string;
	values?: string[];
	components?: ModalNode[];
	component?: ModalNode;
};

/**
 * モーダル送信の値を `custom_id -> 値` に開く。
 *
 * Discord は `data.components`（Action Row / Label の配列）で返す。Text Input は `value`、
 * String Select などの選択系は `values` 配列で返るので、入れ子を歩いて最初の値を拾う。
 */
export function modalValues(interaction: APIModalSubmitInteraction): Record<string, string> {
	const values: Record<string, string> = {};
	const walk = (nodes: readonly ModalNode[]) => {
		for (const node of nodes) {
			if (node.custom_id) {
				if (node.type === ComponentType.TextInput) {
					values[node.custom_id] = node.value ?? '';
				} else if (node.values !== undefined) {
					values[node.custom_id] = node.values[0] ?? '';
				}
			}
			if (node.components) walk(node.components);
			if (node.component) walk([node.component]);
		}
	};
	walk((interaction.data.components ?? []) as unknown as ModalNode[]);
	return values;
}
