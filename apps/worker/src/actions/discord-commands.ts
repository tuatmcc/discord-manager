import { ApplicationCommandOptionType } from 'discord-api-types/v10';

export type DiscordCommandOptionDefinition = {
	type: number;
	name: string;
	description: string;
	required?: boolean;
	options?: DiscordCommandOptionDefinition[];
	choices?: { name: string; value: string }[];
	min_value?: number;
	max_value?: number;
};

export type DiscordCommandDefinition = {
	name: string;
	description: string;
	options: DiscordCommandOptionDefinition[];
};
import { actionInputSchema, listActions, type AnyActionDefinition } from './registry';

/**
 * Discord コマンド定義は action 定義から生成する（正は registry）。
 * `commands.json` はこの生成結果のスナップショットで、`scripts/generate-commands.ts` が書き直す。
 * action id の形（<top>.<sub> / <top>.<group>.<sub>）がそのままコマンド階層になる。
 */
const TOP_LEVEL_DESCRIPTIONS: Record<string, string> = {
	member: '部員情報',
};

const GROUP_DESCRIPTIONS: Record<string, string> = {
	'member.roles': '学年とロールの対応（管理者のみ）',
};

type JsonRecord = Record<string, unknown>;

function asRecord(value: unknown): JsonRecord {
	return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as JsonRecord) : {};
}

function truncateDescription(text: string): string {
	return text.length > 100 ? text.slice(0, 100) : text;
}

function commandDescription(action: AnyActionDefinition): string {
	const suffix = action.permission === 'admin' && !action.description.includes('管理者') ? '（管理者のみ）' : '';
	return truncateDescription(`${action.description}${suffix}`);
}

function optionFor(name: string, schema: JsonRecord, required: boolean): DiscordCommandOptionDefinition {
	const description = truncateDescription(typeof schema.description === 'string' ? schema.description : name);
	const base = { name, description, required };
	if (name === 'user') {
		return { ...base, type: ApplicationCommandOptionType.User };
	}
	if (schema.type === 'integer' || schema.type === 'number') {
		return {
			...base,
			type: ApplicationCommandOptionType.Integer,
			...(typeof schema.minimum === 'number' ? { min_value: schema.minimum } : {}),
			...(typeof schema.maximum === 'number' ? { max_value: schema.maximum } : {}),
		};
	}
	if (Array.isArray(schema.enum)) {
		return {
			...base,
			type: ApplicationCommandOptionType.String,
			choices: schema.enum.map((value) => ({ name: String(value), value: String(value) })),
		};
	}
	if (schema.type === 'boolean') {
		return { ...base, type: ApplicationCommandOptionType.Boolean };
	}
	return { ...base, type: ApplicationCommandOptionType.String };
}

function optionsFor(action: AnyActionDefinition): DiscordCommandOptionDefinition[] {
	const schema = actionInputSchema(action);
	const properties = asRecord(schema.properties);
	const required = new Set(Array.isArray(schema.required) ? schema.required.filter((v): v is string => typeof v === 'string') : []);
	return Object.entries(properties).map(([name, property]) => optionFor(name, asRecord(property), required.has(name)));
}

export function buildDiscordCommands(): DiscordCommandDefinition[] {
	const byTop = new Map<string, AnyActionDefinition[]>();
	for (const action of listActions()) {
		if (action.surfaces?.discord !== true) continue;
		const top = action.id.split('.')[0] as string;
		const list = byTop.get(top) ?? [];
		list.push(action);
		byTop.set(top, list);
	}

	const commands: DiscordCommandDefinition[] = [];
	for (const top of [...byTop.keys()].sort()) {
		const actions = byTop.get(top) ?? [];
		const groups = new Map<string, AnyActionDefinition[]>();
		const subs: AnyActionDefinition[] = [];
		for (const action of actions) {
			const segments = action.id.split('.');
			const middle = segments.slice(1, -1);
			if (middle.length === 0) {
				subs.push(action);
			} else if (middle.length === 1) {
				const groupKey = `${top}.${middle[0]}`;
				const list = groups.get(groupKey) ?? [];
				list.push(action);
				groups.set(groupKey, list);
			} else {
				throw new Error(`Discord コマンドにできない階層の深さです: ${action.id}`);
			}
		}

		const toSubcommand = (action: AnyActionDefinition): DiscordCommandOptionDefinition => ({
			type: ApplicationCommandOptionType.Subcommand,
			name: action.id.split('.').at(-1) ?? action.id,
			description: commandDescription(action),
			options: optionsFor(action),
		});

		const options: DiscordCommandOptionDefinition[] = subs
			.map(toSubcommand)
			.concat(
				[...groups.entries()].map(([groupKey, groupActions]): DiscordCommandOptionDefinition => ({
					type: ApplicationCommandOptionType.SubcommandGroup,
					name: groupKey.split('.')[1] as string,
					description: truncateDescription(GROUP_DESCRIPTIONS[groupKey] ?? groupKey),
					options: groupActions.sort((a, b) => a.id.localeCompare(b.id)).map(toSubcommand),
				})),
			)
			.sort((a, b) => a.name.localeCompare(b.name));

		commands.push({
			name: top,
			description: truncateDescription(TOP_LEVEL_DESCRIPTIONS[top] ?? top),
			options,
		});
	}
	return commands;
}
