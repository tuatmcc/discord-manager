#!/usr/bin/env node
import { createServer } from 'node:http';
import { parseArgs } from 'node:util';

const { values } = parseArgs({
	options: {
		port: { type: 'string', default: '8788' },
	},
});
const port = Number(values.port ?? 8788);

function role(id, name, position, color, managed) {
	return {
		id,
		name,
		color,
		colors: { primary_color: color, secondary_color: null },
		hoist: false,
		position,
		permissions: '0',
		managed,
		mentionable: false,
		flags: 0,
	};
}

function reply(method, pathname) {
	if (method === 'GET') {
		if (pathname === '/users/@me') return { status: 200, body: { id: 'sim-bot', username: 'dev bot' } };
		const member = /^\/guilds\/[^/]+\/members\/([^/]+)$/.exec(pathname);
		if (member && member[1] !== '@me') {
			if (member[1] === 'sim-bot') {
				return { status: 200, body: { user: { id: 'sim-bot', username: 'dev bot' }, roles: ['900000000000000100'] } };
			}
			return { status: 200, body: { user: { id: member[1], username: 'dev-user' }, roles: [] } };
		}
		const guild = /^\/guilds\/([^/]+)\/(roles|channels)$/.exec(pathname);
		if (guild) {
			if (guild[2] === 'roles') {
				return {
					status: 200,
					body: [
						role(guild[1], '@everyone', 0, 0, false),
						role('900000000000000100', 'dev bot', 10, 0, true),
						role('900000000000000111', '1年生', 4, 0x5865f2, false),
						role('900000000000000112', '2年生', 3, 0x57f287, false),
						role('900000000000000113', '3年生', 2, 0xfee75c, false),
						role('900000000000000114', '4年生', 1, 0xeb459e, false),
					],
				};
			}
			return {
				status: 200,
				body: [
					{ id: '900000000000000201', name: '承認通知（ダミー）', type: 0, position: 0 },
					{ id: '900000000000000202', name: '全体連絡（ダミー）', type: 0, position: 1 },
				],
			};
		}
	}
	if ((method === 'PUT' || method === 'DELETE') && /^\/guilds\/[^/]+\/members\/[^/]+\/roles\/[^/]+$/.test(pathname)) {
		return { status: 204 };
	}
	if (
		method === 'POST' &&
		(/^\/channels\/[^/]+\/messages$/.test(pathname) ||
			/^\/users\/@me\/channels$/.test(pathname) ||
			/^\/channels\/[^/]+\/messages\/[^/]+$/.test(pathname))
	) {
		return { status: 200, body: { id: 'dev-message' } };
	}
	if (
		method === 'PATCH' &&
		(/^\/channels\/[^/]+\/messages\/[^/]+$/.test(pathname) || /^\/webhooks\/[^/]+\/[^/]+\/messages\/(?:@|%40)original$/.test(pathname))
	) {
		return { status: 200, body: { id: 'dev-message' } };
	}
	return { status: 404, body: { message: `fake discord: unknown route ${method} ${pathname}`, code: 0 } };
}

const server = createServer((request, response) => {
	const chunks = [];
	request.on('data', (chunk) => chunks.push(chunk));
	request.on('end', () => {
		const url = new URL(request.url ?? '/', `http://127.0.0.1:${port}`);
		const method = request.method ?? 'GET';
		console.log(`[fake-discord] ${method} ${url.pathname}`);
		const result = reply(method, url.pathname);
		if (result.status === 204) {
			response.writeHead(204);
			response.end();
			return;
		}
		response.writeHead(result.status, { 'content-type': 'application/json' });
		response.end(JSON.stringify(result.body));
	});
});

server.listen(port, '127.0.0.1', () => {
	console.log(`偽の Discord API（開発用）: http://127.0.0.1:${port}`);
});
