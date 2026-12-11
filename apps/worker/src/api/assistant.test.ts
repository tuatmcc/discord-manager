import { Hono } from 'hono';
import { describe, expect, it, vi } from 'vitest';
import type { GuildStoreApi } from '../guild-store/contract';
import type { DiscordRest } from '../discord/rest';
import { ASSISTANT_MAX_MESSAGE_LENGTH, type AskAssistant, type AssistantReply } from '../assistant/protocol';
import { api, type RunAction } from './router';

const reply: AssistantReply = {
	reply: '学部3年の在籍者は2人。',
	actions: [{ id: 'member.list', ok: true, pendingId: null }],
};

function testApp(askAssistant: AskAssistant) {
	const app = new Hono<{
		Variables: {
			guildStore: GuildStoreApi;
			rest: DiscordRest;
			guildId: string;
			runAction: RunAction;
			askAssistant: AskAssistant;
		};
	}>();
	app.use('/g/:guildId/*', async (c, next) => {
		c.set('guildStore', {} as GuildStoreApi);
		c.set('rest', {} as DiscordRest);
		c.set('guildId', '967510601578446941');
		c.set('runAction', vi.fn<RunAction>() as RunAction);
		c.set('askAssistant', askAssistant);
		await next();
	});
	app.route('/g/:guildId', api);
	return app;
}

function post(app: ReturnType<typeof testApp>, body: unknown) {
	return app.request('/g/967510601578446941/assistant', {
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify(body),
	});
}

describe('POST /assistant', () => {
	it('reply と実行した action を返す', async () => {
		const askAssistant = vi.fn<AskAssistant>(async () => reply);
		const response = await post(testApp(askAssistant), { message: '学部3年を一覧して' });

		expect(response.status).toBe(200);
		await expect(response.json()).resolves.toEqual(reply);
		expect(askAssistant).toHaveBeenCalledWith('学部3年を一覧して');
	});

	it('実行中なら 409 busy を返す', async () => {
		const askAssistant = vi.fn<AskAssistant>(async () => ({ busy: true }));
		const response = await post(testApp(askAssistant), { message: 'こんにちは' });

		expect(response.status).toBe(409);
		await expect(response.json()).resolves.toEqual({ error: 'busy' });
	});

	it('2000 文字を超える message は 400', async () => {
		const askAssistant = vi.fn<AskAssistant>(async () => reply);
		const response = await post(testApp(askAssistant), { message: 'あ'.repeat(ASSISTANT_MAX_MESSAGE_LENGTH + 1) });

		expect(response.status).toBe(400);
		expect(askAssistant).not.toHaveBeenCalled();
	});

	it('2000 文字ちょうどは通す', async () => {
		const askAssistant = vi.fn<AskAssistant>(async () => reply);
		const response = await post(testApp(askAssistant), { message: 'あ'.repeat(ASSISTANT_MAX_MESSAGE_LENGTH) });

		expect(response.status).toBe(200);
	});

	it('空文字と文字列でない message は 400', async () => {
		const askAssistant = vi.fn<AskAssistant>(async () => reply);
		expect((await post(testApp(askAssistant), { message: '   ' })).status).toBe(400);
		expect((await post(testApp(askAssistant), { message: 42 })).status).toBe(400);
		expect(askAssistant).not.toHaveBeenCalled();
	});
});
