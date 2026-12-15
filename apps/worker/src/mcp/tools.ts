import '../actions';
import { actionCatalog, listActions } from '../actions/registry';

/**
 * MCP ツール定義。action カタログ（registry が正）を MCP の形に投影するだけの層。
 * `surfaces.mcp` を付けた action だけが公開され、承認専用（internal）は常に出さない。
 */
export type McpTool = {
	name: string;
	description: string;
	inputSchema: Record<string, unknown>;
	annotations: {
		readOnlyHint: boolean;
		destructiveHint: boolean;
		idempotentHint: boolean;
	};
};

export function mcpToolName(actionId: string): string {
	return actionId.replace(/\./g, '_').toLowerCase();
}

/** ID 解決だけならスキーマ生成なしで済むよう、registry を直接引く。 */
export function actionIdForToolName(toolName: string): string | undefined {
	const entry = listActions().find(
		(candidate) => candidate.surfaces?.mcp === true && candidate.internal !== true && mcpToolName(candidate.id) === toolName,
	);
	return entry?.id;
}

export function listMcpTools(): McpTool[] {
	return actionCatalog()
		.filter((entry) => entry.surfaces.mcp && !entry.internal)
		.map((entry) => ({
			name: mcpToolName(entry.id),
			description: entry.guidance ? `${entry.description}。${entry.guidance}` : entry.description,
			inputSchema: entry.inputSchema,
			annotations: {
				readOnlyHint: entry.readOnly,
				destructiveHint: entry.destructive,
				// 読み取りと、定義側で idempotent と宣言した操作（差分だけを積む同期系など）。
				idempotentHint: entry.readOnly || entry.idempotent,
			},
		}));
}
