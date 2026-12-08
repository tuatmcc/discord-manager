import type { Env } from './env';
import { handleInteractionRequest } from './interactions/handle';

export { GuildAgent } from './agent/guild-agent';

export default {
	async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
		const url = new URL(request.url);

		if (url.pathname === '/discord/interactions') {
			if (request.method !== 'POST') return new Response('method not allowed', { status: 405 });
			return handleInteractionRequest(request, env, ctx);
		}

		if (url.pathname === '/health') {
			return Response.json({ ok: true });
		}

		return new Response('not found', { status: 404 });
	},
} satisfies ExportedHandler<Env>;
