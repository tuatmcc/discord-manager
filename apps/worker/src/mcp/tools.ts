import '../actions';
import { actionCatalog, listActions } from '../actions/registry';
import type { ActionId } from '../domain/action-ids';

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

export function actionIdForToolName(toolName: string): ActionId | undefined {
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
				idempotentHint: entry.readOnly || entry.idempotent,
			},
		}));
}
