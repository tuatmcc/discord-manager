#!/usr/bin/env node
/**
 * commands.json をギルドスコープで登録する。
 *
 *   DISCORD_APPLICATION_ID=... DISCORD_GUILD_ID=... DISCORD_BOT_TOKEN=... pnpm register:commands
 *
 * ギルドスコープにすると即時反映される（グローバルは反映に時間がかかる）。
 */
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { Routes } from 'discord-api-types/v10';
import type { RESTPutAPIApplicationGuildCommandsJSONBody, RESTPutAPIApplicationGuildCommandsResult } from 'discord-api-types/v10';

const applicationId = process.env.DISCORD_APPLICATION_ID;
const guildId = process.env.DISCORD_GUILD_ID;
const token = process.env.DISCORD_BOT_TOKEN;

if (!applicationId || !guildId || !token) {
	console.error('DISCORD_APPLICATION_ID / DISCORD_GUILD_ID / DISCORD_BOT_TOKEN を環境変数で渡す');
	process.exit(1);
}

const manifestPath = fileURLToPath(new URL('../commands.json', import.meta.url));
const commands = JSON.parse(await readFile(manifestPath, 'utf8')) as RESTPutAPIApplicationGuildCommandsJSONBody;

const response = await fetch(`https://discord.com/api/v10${Routes.applicationGuildCommands(applicationId, guildId)}`, {
	method: 'PUT',
	headers: {
		Authorization: `Bot ${token}`,
		'Content-Type': 'application/json',
	},
	body: JSON.stringify(commands),
});

if (!response.ok) {
	console.error(`登録に失敗: ${response.status} ${await response.text()}`);
	process.exit(1);
}

const registered = (await response.json()) as RESTPutAPIApplicationGuildCommandsResult;
console.log(`${registered.length} 件のコマンドを登録した`);
