import { Hono } from 'hono';
import { validator } from 'hono/validator';
import type { AskAssistant } from './protocol';

export const ASSISTANT_MAX_MESSAGE_LENGTH = 2000;

/**
 * ギルドごとのアシスタント。`/api/g/:guildId` に mount する。
 *
 * `Env` を持たない（askAssistant は app.ts が差し込む）ので、dashboard は
 * `hc<AssistantApiType>` で型だけを import できる。
 */
export const assistantApi = new Hono<{ Variables: { askAssistant: AskAssistant } }>().post(
	'/assistant',
	validator('json', (value, c) => {
		const message = typeof value === 'object' && value !== null ? (value as { message?: unknown }).message : undefined;
		if (typeof message !== 'string') return c.json({ error: 'message must be a string' }, 400);
		if (message.trim().length === 0) return c.json({ error: 'message must not be empty' }, 400);
		if (message.length > ASSISTANT_MAX_MESSAGE_LENGTH) {
			return c.json({ error: `message must be at most ${ASSISTANT_MAX_MESSAGE_LENGTH} characters` }, 400);
		}
		return { message };
	}),
	async (c) => {
		const result = await c.get('askAssistant')(c.req.valid('json').message);
		if ('busy' in result) return c.json({ error: 'busy' }, 409);
		return c.json(result);
	},
);

export type AssistantApiType = typeof assistantApi;
