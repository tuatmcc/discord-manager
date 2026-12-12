#!/usr/bin/env node
/**
 * 起動中の `cf dev` に署名付きの interaction を送り、偽の Discord API が受け取った返信を表示する。
 *
 * 使い方:
 *   pnpm --filter @discord-manager/worker simulate --url http://127.0.0.1:8787 member whoami --user 123...
 *   pnpm --filter @discord-manager/worker simulate --url http://127.0.0.1:8787 member list --admin --user 123...
 */
import { createServer } from 'node:http';
import { readFile, writeFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { resolve } from 'node:path';
import {
	DEFAULT_GUILD_ID,
	ackText,
	commandInteraction,
	componentInteraction,
	modalSubmitInteraction,
	modalSummary,
	pingInteraction,
	type SimulationUser,
} from '../src/testing/interaction-harness';
import { plainText } from '../src/discord/components';
import { bytesToHex, hexToBytes } from '../src/lib/hex';

type CliValues = {
	user?: string;
	name?: string;
	admin?: boolean;
	guild?: string;
	option?: string[];
	component?: string;
	modal?: string;
	value?: string[];
	ping?: boolean;
	url?: string;
	'fake-port'?: string;
	timeout?: string;
};

const { values, positionals } = parseArgs({
	allowPositionals: true,
	options: {
		user: { type: 'string' },
		name: { type: 'string' },
		admin: { type: 'boolean', default: false },
		guild: { type: 'string' },
		option: { type: 'string', multiple: true },
		component: { type: 'string' },
		modal: { type: 'string' },
		value: { type: 'string', multiple: true },
		ping: { type: 'boolean', default: false },
		url: { type: 'string' },
		'fake-port': { type: 'string' },
		timeout: { type: 'string' },
	},
});

const cli = values as CliValues;
const guildId = cli.guild ?? DEFAULT_GUILD_ID;
const userId = cli.user ?? '111111111111111111';
const userName = cli.name ?? 'sim-user';
const user: SimulationUser = { id: userId, name: userName, admin: cli.admin === true };
const timeoutMs = Number(cli.timeout ?? 10_000);
const fakePort = Number(cli['fake-port'] ?? 8788);

function keyValue(values: string[] | undefined, label: string): Record<string, string> {
	const result: Record<string, string> = {};
	for (const value of values ?? []) {
		const separator = value.indexOf('=');
		if (separator <= 0) throw new Error(`${label} は key=value の形式で指定してください: ${value}`);
		result[value.slice(0, separator)] = value.slice(separator + 1);
	}
	return result;
}

function buildPayload() {
	if (cli.ping) return pingInteraction();
	if (cli.component) return componentInteraction({ customId: cli.component, user, guildId });
	if (cli.modal) {
		return modalSubmitInteraction({ customId: cli.modal, values: keyValue(cli.value, '--value'), user, guildId });
	}
	const path = positionals.join(' ').trim();
	if (!path) {
		throw new Error('コマンドを指定してください（例: simulate --url http://127.0.0.1:8787 member whoami --user 123...）');
	}
	return commandInteraction({ path, options: keyValue(cli.option, '--option'), user, guildId });
}

type DevKeys = { publicKey: string; privateKey: string };

function readKeyFile(text: string): DevKeys {
	const parsed = JSON.parse(text) as Partial<DevKeys>;
	if (typeof parsed.publicKey !== 'string' || typeof parsed.privateKey !== 'string') {
		throw new Error('.dev.keys.json の形式が壊れている');
	}
	return { publicKey: parsed.publicKey, privateKey: parsed.privateKey };
}

async function loadOrCreateKeys(): Promise<DevKeys> {
	const path = resolve(process.cwd(), '.dev.keys.json');
	try {
		return readKeyFile(await readFile(path, 'utf8'));
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
	}

	const pair = (await crypto.subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify'])) as CryptoKeyPair;
	const keys: DevKeys = {
		publicKey: bytesToHex((await crypto.subtle.exportKey('raw', pair.publicKey)) as ArrayBuffer),
		privateKey: bytesToHex((await crypto.subtle.exportKey('pkcs8', pair.privateKey)) as ArrayBuffer),
	};
	await writeFile(path, `${JSON.stringify(keys, null, '\t')}\n`);
	console.log(`開発用の鍵を作成しました: ${path}`);
	return keys;
}

async function assertDevVars(keys: DevKeys) {
	const path = resolve(process.cwd(), '.dev.vars');
	const text = await readFile(path, 'utf8').catch(() => '');
	const match = /^DISCORD_PUBLIC_KEY=(.*)$/m.exec(text);
	const configured = match?.[1]?.trim().replace(/^['"]|['"]$/g, '') ?? '';
	if (configured !== keys.publicKey) {
		console.error(`.dev.vars の DISCORD_PUBLIC_KEY が開発用の鍵と一致しません。次を設定して cf dev を起動し直してください:\n`);
		console.error(`DISCORD_PUBLIC_KEY=${keys.publicKey}\n`);
		console.error('（実際の Discord に接続するときは元の公開鍵に戻してください）');
		process.exitCode = 1;
		throw new Error('DISCORD_PUBLIC_KEY mismatch');
	}

	const apiBase = /^DISCORD_API_BASE=(.*)$/m
		.exec(text)?.[1]
		?.trim()
		.replace(/^['"]|['"]$/g, '');
	if (apiBase !== `http://127.0.0.1:${fakePort}`) {
		console.warn(
			`.dev.vars の DISCORD_API_BASE が偽の Discord を指していません。cf dev を次のように起動するか、.dev.vars に設定してください:\n` +
				`  cf dev -- --var DISCORD_API_BASE:http://127.0.0.1:${fakePort}\n`,
		);
	}
}

function fakeDiscordResponse(method: string, path: string): unknown {
	if (method === 'GET') {
		if (/\/users\/@me\/guilds\/[^/]+\/member$/.test(path)) return { user: { id: 'sim-bot', username: 'simulated bot' }, roles: [] };
		const member = /\/guilds\/[^/]+\/members\/([^/]+)$/.exec(path);
		if (member) return { user: { id: member[1], username: 'simulated' }, roles: [] };
		if (/\/guilds\/[^/]+\/roles$/.test(path)) return [];
		if (/\/users\/@me\/guilds/.test(path)) return [];
	}
	if (method === 'POST' && path.endsWith('/users/@me/channels')) return { id: 'sim-dm-channel' };
	return { id: `sim-${method.toLowerCase()}` };
}

async function startFakeDiscord() {
	let resolveReply!: (text: string) => void;
	let rejectReply!: (error: Error) => void;
	const reply = new Promise<string>((resolvePromise, rejectPromise) => {
		resolveReply = resolvePromise;
		rejectReply = rejectPromise;
	});
	const timer = setTimeout(() => rejectReply(new Error(`偽の Discord API が ${timeoutMs}ms 以内に返信を受け取りませんでした`)), timeoutMs);

	const server = createServer(async (request, response) => {
		const chunks: Buffer[] = [];
		for await (const chunk of request) chunks.push(Buffer.from(chunk));
		const rawBody = Buffer.concat(chunks).toString('utf8');
		const url = new URL(request.url ?? '/', `http://127.0.0.1:${fakePort}`);
		const path = url.pathname;
		const method = request.method ?? 'GET';
		let body: unknown;
		if (rawBody !== '') {
			try {
				body = JSON.parse(rawBody) as unknown;
			} catch {
				body = rawBody;
			}
		}

		const text = (() => {
			if (typeof body !== 'object' || body === null) return null;
			const record = body as { components?: unknown; content?: unknown };
			if (Array.isArray(record.components)) return plainText(record.components as Parameters<typeof plainText>[0]);
			return typeof record.content === 'string' ? record.content : null;
		})();
		if (text) {
			console.log(`\n[fake-discord] ${method} ${path}\n${text}`);
			resolveReply(text);
		} else {
			console.log(`[fake-discord] ${method} ${path}`);
		}

		response.writeHead(200, { 'content-type': 'application/json' });
		response.end(JSON.stringify(fakeDiscordResponse(method, path)));
	});

	await new Promise<void>((resolvePromise, rejectPromise) => {
		server.once('error', rejectPromise);
		server.listen(fakePort, '127.0.0.1', resolvePromise);
	});
	console.log(
		`偽の Discord API: http://127.0.0.1:${fakePort}（${resolve(process.cwd(), '.dev.vars')} の DISCORD_API_BASE をここに向ける）`,
	);

	return {
		waitForReply: () => reply,
		close: () =>
			new Promise<void>((resolvePromise) => {
				clearTimeout(timer);
				server.close(() => resolvePromise());
			}),
	};
}

async function run() {
	const url = (cli.url ?? '').replace(/\/$/, '');
	if (!url) throw new Error('--url を指定してください（例: --url http://127.0.0.1:8787）');
	const keys = await loadOrCreateKeys();
	await assertDevVars(keys);

	const discord = await startFakeDiscord();
	try {
		const rawBody = JSON.stringify(buildPayload());
		const timestamp = String(Math.floor(Date.now() / 1000));
		const privateKey = await crypto.subtle.importKey('pkcs8', hexToBytes(keys.privateKey), { name: 'Ed25519' }, false, ['sign']);
		const signature = bytesToHex(await crypto.subtle.sign('Ed25519', privateKey, new TextEncoder().encode(`${timestamp}${rawBody}`)));

		const response = await fetch(`${url}/discord/interactions`, {
			method: 'POST',
			headers: {
				'content-type': 'application/json',
				'x-signature-ed25519': signature,
				'x-signature-timestamp': timestamp,
			},
			body: rawBody,
		});
		const ackBody = (await response.json().catch(() => null)) as unknown;
		console.log(`\nACK ${response.status}`);
		console.log(JSON.stringify(ackBody, null, 2));

		const type = typeof ackBody === 'object' && ackBody !== null ? (ackBody as { type?: unknown }).type : undefined;
		if (type === 1) {
			console.log('\nPONG');
			return;
		}

		const modal = modalSummary(ackBody);
		if (modal) {
			console.log(`\nMODAL: ${modal.title}`);
			if (modal.text) console.log(modal.text);
			return;
		}

		const immediate = ackText(ackBody);
		if (immediate) {
			console.log('\n--- reply ---');
			console.log(immediate);
			return;
		}

		if (type !== 5 && type !== 6) return;

		console.log('\n--- 偽の Discord API が受け取った返信 ---');
		console.log(await discord.waitForReply());
	} finally {
		await discord.close();
	}
}

try {
	await run();
} catch (error) {
	console.error(error instanceof Error ? error.message : String(error));
	process.exitCode = 1;
}
