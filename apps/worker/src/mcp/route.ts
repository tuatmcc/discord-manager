import { Hono } from 'hono';
import type { RunAction } from '../api/router';
import { handleMcpMessage } from './handler';
import { listMcpTools } from './tools';

type McpEnv = {
	Variables: {
		runAction: RunAction;
	};
};

export const mcp = new Hono<McpEnv>()
	.post('/', async (c) => {
		let body: unknown;
		try {
			body = await c.req.json();
		} catch {
			return c.json({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'parse error' } }, 400);
		}
		const result = await handleMcpMessage(body, {
			runAction: (actionId, input) => c.get('runAction')(actionId, input),
			tools: listMcpTools(),
		});
		if (result === null || (Array.isArray(result) && result.length === 0)) return c.body(null, 202);
		return c.json(result);
	})
	.get('/', (c) => c.json({ jsonrpc: '2.0', id: null, error: { code: -32601, message: 'stateless server: use POST' } }, 405));
