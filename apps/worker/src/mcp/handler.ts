import type { ActionOutcome } from '../actions/outcome';
import type { ActionId } from '../domain/action-ids';
import { listMcpTools, actionIdForToolName, type McpTool } from './tools';

export type RunActionForMcp = (actionId: ActionId, input: Record<string, unknown>) => Promise<ActionOutcome>;

export type McpHandlerDeps = {
	runAction: RunActionForMcp;
	tools?: McpTool[];
	actionIdForTool?: (toolName: string) => ActionId | undefined;
};

type JsonRpcId = string | number | null;

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function success(id: JsonRpcId, result: unknown): Record<string, unknown> {
	return { jsonrpc: '2.0', id, result };
}

function failure(id: JsonRpcId, code: number, message: string): Record<string, unknown> {
	return { jsonrpc: '2.0', id, error: { code, message } };
}

const SUPPORTED_PROTOCOL_VERSIONS = ['2025-06-18', '2025-03-26'] as const;

async function handleSingle(message: unknown, deps: McpHandlerDeps): Promise<Record<string, unknown> | null> {
	const rawId = isRecord(message) && 'id' in message ? message.id : undefined;
	const id = (typeof rawId === 'string' || typeof rawId === 'number' ? rawId : undefined) as JsonRpcId | undefined;
	// id 付きの不正リクエストには -32600 を返す。id の無いもの（通知）は応答しない。
	if (!isRecord(message) || typeof message.method !== 'string' || message.jsonrpc !== '2.0') {
		return id === undefined ? null : failure(id, -32600, 'invalid request');
	}
	const params = isRecord(message.params) ? message.params : {};
	if (id === undefined) return null;

	switch (message.method) {
		case 'initialize': {
			// サーバーが対応する版だけを返す（未対応の要求には既定版で応答する）。
			const requested = typeof params.protocolVersion === 'string' ? params.protocolVersion : '';
			const protocolVersion = (SUPPORTED_PROTOCOL_VERSIONS as readonly string[]).includes(requested) ? requested : '2025-03-26';
			return success(id, {
				protocolVersion,
				capabilities: { tools: { listChanged: false } },
				serverInfo: { name: 'discord-manager', version: '0.0.0' },
				instructions:
					'部員管理ボットの操作と判別用ツール。承認待ちの一覧・承認・却下・通知再送ができ、承認すると申請された操作（内部の実行専用アクション）を実行します。ロール同期は即時反映ではなく順番に反映され、判定できない人（学年不明・対応なし・対応先削除済み）には変更を加えません。個別の注意点は各ツールの説明（guidance）に従ってください。',
			});
		}
		case 'ping':
			return success(id, {});
		case 'tools/list':
			return success(id, { tools: deps.tools ?? listMcpTools() });
		case 'tools/call': {
			const name = typeof params.name === 'string' ? params.name : '';
			const actionId = (deps.actionIdForTool ?? actionIdForToolName)(name);
			if (actionId === undefined) return failure(id, -32602, `unknown tool: ${name}`);
			const args = isRecord(params.arguments) ? params.arguments : {};
			const outcome = await deps.runAction(actionId, args);
			const structuredContent = outcome.data ?? { status: outcome.status, code: outcome.code, pendingId: outcome.pendingId };
			return success(id, {
				// structuredContent を持たない旧クライアントにも届くよう、data はテキストとしても並列する。
				content: [
					{ type: 'text', text: outcome.message },
					{ type: 'text', text: JSON.stringify(structuredContent) },
				],
				structuredContent,
				isError: outcome.status === 'error',
			});
		}
		default:
			return failure(id, -32601, `method not found: ${message.method}`);
	}
}

/** stateless な MCP ハンドラ。通知は応答なし、それ以外は JSON-RPC 応答を返す（バッチは常に配列で返す）。 */
export async function handleMcpMessage(message: unknown, deps: McpHandlerDeps): Promise<unknown> {
	if (Array.isArray(message)) {
		const responses = await Promise.all(message.map((entry) => handleSingle(entry, deps)));
		return responses.filter((entry) => entry !== null);
	}
	return handleSingle(message, deps);
}
