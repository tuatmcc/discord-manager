import { InteractionType } from 'discord-api-types/v10';
import type {
	APIApplicationCommandInteraction,
	APIMessageComponentInteraction,
	APIModalSubmitInteraction,
	APIPingInteraction,
} from 'discord-api-types/v10';
import manifest from '../../commands.json' with { type: 'json' };
import { app } from '../app';
import { plainText } from '../discord/components';
import { MANAGE_GUILD } from '../discord/permissions';
import { bytesToHex } from '../lib/hex';
import type { GuildStoreApi } from '../guild-store/contract';

export const DEFAULT_GUILD_ID = '967510601578446941';

type ManifestOption = {
	type: number;
	name: string;
	required?: boolean;
	options?: ManifestOption[];
};

type ManifestCommand = {
	name: string;
	options?: ManifestOption[];
};

const commands = manifest as ManifestCommand[];

export type SimulationUser = {
	id: string;
	name: string;
	admin?: boolean;
};

export type DiscordFixture = {
	/** GET /guilds/:guildId/members/:userId の応答。 */
	member?: unknown;
	/** GET /guilds/:guildId/roles の応答。 */
	roles?: unknown;
};

export type RecordedDiscordRequest = {
	method: string;
	path: string;
	body: unknown;
};

export type InteractionSimulation = {
	ack: { status: number; body: unknown };
	replies: string[];
	requests: RecordedDiscordRequest[];
	store: GuildStoreApi;
};

export type SimulateOptions = {
	/** 実 DO の stub を渡す。保存則・並行性を検証したいときは cloudflare:test で用意する。 */
	store: GuildStoreApi;
	discord?: DiscordFixture;
	guildId?: string;
};

function manifestOptions(options: ManifestOption[] | undefined, provided: Record<string, unknown>): Record<string, unknown>[] {
	const result: Record<string, unknown>[] = [];
	for (const option of options ?? []) {
		const value = provided[option.name];
		if (value === undefined) {
			if (option.required) throw new Error(`必須の option が無い: ${option.name}`);
			continue;
		}
		result.push({ name: option.name, type: option.type, value: convertValue(option.type, value) });
	}
	return result;
}

function convertValue(type: number, value: unknown): unknown {
	switch (type) {
		case 4:
		case 10:
			return typeof value === 'number' ? value : Number(value);
		case 5:
			return value === true || value === 'true';
		default:
			return String(value);
	}
}

function findNode(options: ManifestOption[] | undefined, name: string): ManifestOption | undefined {
	return options?.find((option) => option.name === name);
}

function commandPayload(path: string[], options: Record<string, unknown>) {
	const [rootName, ...rest] = path;
	const root = commands.find((command) => command.name === rootName);
	if (!root) throw new Error(`コマンドが無い: ${rootName}`);

	if (rest.length === 0) {
		return { name: root.name, type: 1, options: manifestOptions(root.options, options) };
	}

	let nodes = root.options;
	const chain: ManifestOption[] = [];
	for (const name of rest) {
		const node = findNode(nodes, name);
		if (!node) {
			const available = (nodes ?? []).filter((option) => option.type === 1 || option.type === 2).map((option) => option.name);
			throw new Error(`コマンドが無い: ${path.join(' ')}（${nodes ? `${rootName} の候補: ${available.join(', ')}` : '候補なし'}）`);
		}
		chain.push(node);
		nodes = node.options;
	}

	const leaf = chain.at(-1);
	if (!leaf) throw new Error('コマンドの解決に失敗した');
	let nested: Record<string, unknown>[] = manifestOptions(leaf.options, options);
	for (let index = chain.length - 1; index >= 0; index -= 1) {
		const node = chain[index]!;
		nested = [{ name: node.name, type: node.type, options: nested }];
	}
	return { name: root.name, type: 1, options: nested };
}

function baseInteraction(input: { user: SimulationUser; guildId: string; id: string }) {
	return {
		id: input.id,
		application_id: '1579856792328999015',
		token: `sim-token-${input.id}`,
		version: 1,
		guild_id: input.guildId,
		app_permissions: '0',
		member: {
			user: { id: input.user.id, username: input.user.name, global_name: input.user.name },
			roles: [],
			permissions: input.user.admin ? String(MANAGE_GUILD) : '0',
		},
	};
}

export function commandInteraction(input: {
	path: string;
	options?: Record<string, unknown>;
	user: SimulationUser;
	guildId?: string;
}): APIApplicationCommandInteraction {
	const guildId = input.guildId ?? DEFAULT_GUILD_ID;
	const data = commandPayload(input.path.trim().split(/\s+/), input.options ?? {});
	return {
		...baseInteraction({ user: input.user, guildId, id: 'sim-command' }),
		type: InteractionType.ApplicationCommand,
		data: { id: 'sim-command-data', ...data },
	} as unknown as APIApplicationCommandInteraction;
}

export function componentInteraction(input: { customId: string; user: SimulationUser; guildId?: string }): APIMessageComponentInteraction {
	const guildId = input.guildId ?? DEFAULT_GUILD_ID;
	return {
		...baseInteraction({ user: input.user, guildId, id: 'sim-component' }),
		type: InteractionType.MessageComponent,
		data: { custom_id: input.customId, component_type: 2 },
	} as unknown as APIMessageComponentInteraction;
}

export function modalSubmitInteraction(input: {
	customId: string;
	values: Record<string, string>;
	user: SimulationUser;
	guildId?: string;
}): APIModalSubmitInteraction {
	const guildId = input.guildId ?? DEFAULT_GUILD_ID;
	return {
		...baseInteraction({ user: input.user, guildId, id: 'sim-modal' }),
		type: InteractionType.ModalSubmit,
		data: {
			custom_id: input.customId,
			components: [
				{ type: 1, components: Object.entries(input.values).map(([customId, value]) => ({ type: 4, custom_id: customId, value })) },
			],
		},
	} as unknown as APIModalSubmitInteraction;
}

export function pingInteraction(): APIPingInteraction {
	return {
		id: 'sim-ping',
		application_id: '1579856792328999015',
		token: 'sim-token-ping',
		type: InteractionType.Ping,
		version: 1,
	} as unknown as APIPingInteraction;
}

function json(body: unknown, status = 200): Response {
	return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

function textFromMessagePayload(body: unknown): string | null {
	if (typeof body !== 'object' || body === null) return null;
	const record = body as { components?: unknown; content?: unknown };
	if (Array.isArray(record.components)) return plainText(record.components as Parameters<typeof plainText>[0]);
	return typeof record.content === 'string' ? record.content : null;
}

function fakeDiscordFetch(
	input: RequestInfo | URL,
	init: RequestInit | undefined,
	fixture: DiscordFixture,
	recorded: RecordedDiscordRequest[],
	replies: string[],
) {
	const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
	const parsed = new URL(url);
	const path = parsed.pathname + parsed.search;
	const method = init?.method ?? 'GET';
	let body: unknown;
	if (typeof init?.body === 'string' && init.body !== '') {
		try {
			body = JSON.parse(init.body) as unknown;
		} catch {
			body = init.body;
		}
	}
	recorded.push({ method, path, body });

	// メッセージの送信・編集だけ本文を拾って返す。
	if (
		(method === 'POST' && /\/channels\/[^/]+\/messages$/.test(path)) ||
		(method === 'PATCH' && /\/webhooks\/[^/]+\/[^/]+\/messages\/(?:@|%40)original$/.test(path))
	) {
		const text = textFromMessagePayload(body);
		if (text !== null && text !== '') replies.push(text);
		return Promise.resolve(json({ id: `sim-${recorded.length}` }));
	}

	if (method === 'GET') {
		if (/\/users\/@me\/guilds\/[^/]+\/member$/.test(path)) {
			return Promise.resolve(json({ user: { id: 'sim-bot', username: 'simulated bot' }, roles: [] }));
		}
		const memberMatch = /\/guilds\/[^/]+\/members\/([^/]+)$/.exec(path);
		if (memberMatch) {
			const userId = memberMatch[1]!;
			return Promise.resolve(json(fixture.member ?? { user: { id: userId, username: 'simulated' }, roles: [] }));
		}
		if (/\/guilds\/[^/]+\/roles$/.test(path)) return Promise.resolve(json(fixture.roles ?? []));
		if (/\/users\/@me\/guilds/.test(path)) return Promise.resolve(json([]));
	}

	if (method === 'POST' && path.endsWith('/users/@me/channels')) return Promise.resolve(json({ id: 'sim-dm-channel' }));
	return Promise.resolve(json({ id: `sim-${recorded.length}` }));
}

/**
 * 署名付きの interaction を実際の `app` に通し、Discord REST だけを記録用の fetch に差し替える。
 */
export async function simulateInteraction(
	payload: APIApplicationCommandInteraction | APIMessageComponentInteraction | APIModalSubmitInteraction | APIPingInteraction,
	options: SimulateOptions,
): Promise<InteractionSimulation> {
	const store = options.store;
	const guildId = options.guildId ?? DEFAULT_GUILD_ID;
	const fixture: DiscordFixture = options.discord ?? {};

	const pair = (await crypto.subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify'])) as CryptoKeyPair;
	const publicKeyHex = bytesToHex((await crypto.subtle.exportKey('raw', pair.publicKey)) as ArrayBuffer);
	const rawBody = JSON.stringify(payload);
	const timestamp = String(Math.floor(Date.now() / 1000));
	const signature = bytesToHex(await crypto.subtle.sign('Ed25519', pair.privateKey, new TextEncoder().encode(`${timestamp}${rawBody}`)));

	const recorded: RecordedDiscordRequest[] = [];
	const replies: string[] = [];
	const originalFetch = globalThis.fetch;
	globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) =>
		fakeDiscordFetch(input, init, fixture, recorded, replies)) as typeof fetch;

	const tasks: Promise<unknown>[] = [];
	const executionCtx = {
		waitUntil(task: Promise<unknown>) {
			tasks.push(task);
		},
		passThroughOnException() {},
	} as unknown as ExecutionContext;

	try {
		const response = await app.request(
			new Request('http://localhost/discord/interactions', {
				method: 'POST',
				headers: {
					'content-type': 'application/json',
					'x-signature-ed25519': signature,
					'x-signature-timestamp': timestamp,
				},
				body: rawBody,
			}),
			undefined,
			{
				DISCORD_PUBLIC_KEY: publicKeyHex,
				DISCORD_GUILD_ID: guildId,
				DISCORD_BOT_TOKEN: 'sim-token',
				GUILD_AGENT: { idFromName: (name: string) => name, get: () => store },
			} as unknown as Env,
			executionCtx,
		);
		const ackBody = (await response.json().catch(() => null)) as unknown;
		await Promise.allSettled(tasks);
		return { ack: { status: response.status, body: ackBody }, replies, requests: recorded, store };
	} finally {
		globalThis.fetch = originalFetch;
	}
}

export function ackText(body: unknown): string | null {
	if (typeof body !== 'object' || body === null) return null;
	return textFromMessagePayload((body as { data?: unknown }).data);
}

export function modalSummary(body: unknown): { title: string; text: string } | null {
	if (typeof body !== 'object' || body === null) return null;
	const record = body as { type?: unknown; data?: { title?: unknown; components?: unknown } };
	if (record.type !== 9 || !record.data) return null;
	return {
		title: typeof record.data.title === 'string' ? record.data.title : '(no title)',
		text: Array.isArray(record.data.components) ? plainText(record.data.components as Parameters<typeof plainText>[0]) : '',
	};
}
