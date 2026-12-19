import { Hono } from 'hono';
import { describe, expect, it, vi } from 'vitest';
import type { RunAction } from '../api/router';
import type { ActionOutcome } from '../actions/outcome';
import { mcp } from './route';

function testApp(runAction: RunAction) {
	const app = new Hono<{ Variables: { runAction: RunAction } }>();
	app.use('/*', async (c, next) => {
		c.set('runAction', runAction);
		await next();
	});
	app.route('/mcp', mcp);
	return app;
}

function runActionMock(implementation: () => Promise<ActionOutcome>): RunAction {
	return vi.fn(implementation) as unknown as RunAction;
}

describe('MCP route', () => {
	it('tools/list を JSON-RPC で返す', async () => {
		const runAction = runActionMock(async () => ({ status: 'done', message: 'ok', pendingId: null, code: null, data: null }));
		const response = await testApp(runAction).request('/mcp', {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
		});

		expect(response.status).toBe(200);
		const body = (await response.json()) as { result: { tools: { name: string }[] } };
		expect(body.result.tools.map((tool) => tool.name)).toContain('member_roles_check');
	});

	it('tools/call は公開ツールだけを action へ繋ぐ', async () => {
		const runAction = runActionMock(async () => ({
			status: 'done',
			message: '同期しました',
			pendingId: null,
			code: null,
			data: { queued: 2 },
		}));
		const response = await testApp(runAction).request('/mcp', {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({
				jsonrpc: '2.0',
				id: 1,
				method: 'tools/call',
				params: { name: 'member_sync', arguments: { user: '111111111111111111' } },
			}),
		});

		expect(response.status).toBe(200);
		expect(runAction).toHaveBeenCalledWith('member.sync', { user: '111111111111111111' });
		const body = (await response.json()) as { result: { structuredContent: { queued: number } } };
		expect(body.result.structuredContent).toEqual({ queued: 2 });
	});

	it('承認専用ツールは tools/call でも未知のツールとして扱う', async () => {
		const runAction = runActionMock(async () => ({ status: 'done', message: 'ok', pendingId: null, code: null, data: null }));
		const response = await testApp(runAction).request('/mcp', {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({
				jsonrpc: '2.0',
				id: 1,
				method: 'tools/call',
				params: { name: 'member_reset_execute', arguments: { user: '111111111111111111' } },
			}),
		});

		expect(response.status).toBe(200);
		const body = (await response.json()) as { error: { code: number } };
		expect(body.error.code).toBe(-32602);
		expect(runAction).not.toHaveBeenCalled();
	});

	it('通知は 202 で応答本文なし', async () => {
		const runAction = runActionMock(async () => ({ status: 'done', message: 'ok', pendingId: null, code: null, data: null }));
		const response = await testApp(runAction).request('/mcp', {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }),
		});
		expect(response.status).toBe(202);
	});

	it('壊れた JSON は -32700', async () => {
		const runAction = runActionMock(async () => ({ status: 'done', message: 'ok', pendingId: null, code: null, data: null }));
		const response = await testApp(runAction).request('/mcp', {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: 'not json',
		});
		expect(response.status).toBe(400);
		const body = (await response.json()) as { error: { code: number } };
		expect(body.error.code).toBe(-32700);
	});
});
