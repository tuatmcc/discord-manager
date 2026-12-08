import { ComponentType } from 'discord-api-types/v10';
import type { APIModalSubmitInteraction } from 'discord-api-types/v10';

/** モーダルの入れ子（Action Row / Label など）を素直に歩くための最小の型。 */
type ModalNode = {
	type?: number;
	custom_id?: string;
	value?: string;
	components?: ModalNode[];
};

/**
 * モーダル送信の値を `custom_id -> 値` に開く。
 *
 * Discord は `data.components`（Action Row の配列）で返す。ラベル付きコンポーネントが
 * 入る場合もあるので、入れ子を歩いて Text Input だけ拾う。
 */
export function modalValues(interaction: APIModalSubmitInteraction): Record<string, string> {
	const values: Record<string, string> = {};
	const walk = (nodes: readonly ModalNode[]) => {
		for (const node of nodes) {
			if (node.type === ComponentType.TextInput && node.custom_id) {
				values[node.custom_id] = node.value ?? '';
			}
			if (node.components) walk(node.components);
		}
	};
	walk((interaction.data.components ?? []) as unknown as ModalNode[]);
	return values;
}
