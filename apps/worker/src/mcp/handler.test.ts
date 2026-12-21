import { describe, expect, it, vi } from 'vitest';
import type { ActionOutcome } from '../actions/outcome';
import { handleMcpMessage } from './handler';
import type { McpTool } from './tools';
import { mcpToolName } from './tools';
import '../actions';
import { listMcpTools } from './tools';

const tools: McpTool[] = [
	{
		name: 'graderole_check',
		description: 'ずれを確認する',
		inputSchema: { type: 'object', properties: { user: { type: 'string' } } },
		annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
	},
];

function outcome(overrides: Partial<ActionOutcome> = {}): ActionOutcome {
	return { status: 'done', code: null, message: '完了しました', pendingId: null, data: { queued: 1 }, ...overrides };
}

describe('handleMcpMessage', () => {
	it('initialize にプロトコルとサーバー情報を返す', async () => {
		const runAction = vi.fn(async () => outcome());
		const result = (await handleMcpMessage(
			{ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } },
			{ runAction, tools, actionIdForTool: () => undefined },
		)) as { result: { protocolVersion: string; serverInfo: { name: string } } };

		expect(result.result.protocolVersion).toBe('2025-06-18');
		expect(result.result.serverInfo.name).toBe('discord-manager');
	});

	it('通知（id なし）は応答しない', async () => {
		const runAction = vi.fn(async () => outcome());
		const result = await handleMcpMessage(
			{ jsonrpc: '2.0', method: 'notifications/initialized' },
			{ runAction, tools, actionIdForTool: () => undefined },
		);
		expect(result).toBeNull();
	});

	it('tools/list は注入されたツールを返す', async () => {
		const runAction = vi.fn(async () => outcome());
		const result = (await handleMcpMessage(
			{ jsonrpc: '2.0', id: 'a', method: 'tools/list' },
			{ runAction, tools, actionIdForTool: () => undefined },
		)) as { result: { tools: McpTool[] } };
		expect(result.result.tools).toEqual(tools);
	});

	it('tools/call は action を実行し、data を structuredContent に載せる', async () => {
		const runAction = vi.fn(async (_actionId: string, _input: Record<string, unknown>) => outcome());
		const result = (await handleMcpMessage(
			{ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'graderole_check', arguments: { user: '111' } } },
			{ runAction, tools, actionIdForTool: (name) => (name === 'graderole_check' ? 'gradeRole.check' : undefined) },
		)) as { result: { structuredContent: unknown; isError: boolean; content: { text: string }[] } };

		expect(runAction).toHaveBeenCalledWith('gradeRole.check', { user: '111' });
		expect(result.result.structuredContent).toEqual({ queued: 1 });
		expect(result.result.isError).toBe(false);
		expect(result.result.content[0]?.text).toBe('完了しました');
	});

	it('未対応の protocolVersion には対応版を返す', async () => {
		const runAction = vi.fn(async () => outcome());
		const result = (await handleMcpMessage(
			{ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2099-01-01' } },
			{ runAction, tools, actionIdForTool: () => undefined },
		)) as { result: { protocolVersion: string } };
		expect(result.result.protocolVersion).toBe('2025-03-26');
	});

	it('id 付きの不正リクエストには -32600 を返す', async () => {
		const runAction = vi.fn(async () => outcome());
		const result = (await handleMcpMessage({ id: 9, params: {} }, { runAction, tools, actionIdForTool: () => undefined })) as {
			error: { code: number };
		};
		expect(result.error.code).toBe(-32600);
	});

	it('バッチ応答は常に配列で返す', async () => {
		const runAction = vi.fn(async () => outcome());
		const result = (await handleMcpMessage([{ jsonrpc: '2.0', id: 1, method: 'ping' }], {
			runAction,
			tools,
			actionIdForTool: () => undefined,
		})) as unknown[];
		expect(Array.isArray(result)).toBe(true);
		expect(result).toHaveLength(1);
	});

	it('未知のツールは -32602 を返す', async () => {
		const runAction = vi.fn(async () => outcome());
		const result = (await handleMcpMessage(
			{ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'nope', arguments: {} } },
			{ runAction, tools, actionIdForTool: () => undefined },
		)) as { error: { code: number } };
		expect(result.error.code).toBe(-32602);
		expect(runAction).not.toHaveBeenCalled();
	});
});

describe('listMcpTools', () => {
	it('mcp 公開の action だけを出し、internal は出さない', () => {
		const names = listMcpTools().map((tool) => tool.name);
		expect(names).toContain(mcpToolName('gradeRole.check'));
		expect(names).toContain(mcpToolName('member.sync'));
		expect(names).toContain(mcpToolName('member.pending'));
		expect(names).toContain(mcpToolName('pending.approve'));
		expect(names).toContain(mcpToolName('pending.deny'));
		expect(names).toContain(mcpToolName('pending.notify'));
		expect(names).not.toContain(mcpToolName('member.reset.execute'));
		expect(names).not.toContain(mcpToolName('year.rollover.start'));
		expect(names).not.toContain(mcpToolName('member.whoami'));
	});

	it('読み取り専用と破壊的のヒントを action 定義から引く', () => {
		const toolsByName = new Map(listMcpTools().map((tool) => [tool.name, tool]));
		expect(toolsByName.get(mcpToolName('gradeRole.check'))?.annotations.readOnlyHint).toBe(true);
		expect(toolsByName.get(mcpToolName('gradeRole.clear'))?.annotations.destructiveHint).toBe(true);
		expect(toolsByName.get(mcpToolName('member.sync'))?.annotations).toMatchObject({ destructiveHint: true, idempotentHint: true });
		expect(toolsByName.get(mcpToolName('member.pending'))?.annotations.readOnlyHint).toBe(true);
		expect(toolsByName.get(mcpToolName('pending.approve'))?.annotations).toMatchObject({
			readOnlyHint: false,
			destructiveHint: true,
		});
		expect(toolsByName.get(mcpToolName('pending.deny'))?.annotations).toMatchObject({
			readOnlyHint: false,
			destructiveHint: true,
		});
		expect(toolsByName.get(mcpToolName('pending.notify'))?.annotations).toMatchObject({
			readOnlyHint: false,
			destructiveHint: false,
		});
	});
});
