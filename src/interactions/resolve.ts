import { ApplicationCommandOptionType, InteractionType } from 'discord-api-types/v10';
import type {
	APIApplicationCommandInteractionDataOption,
	APIApplicationCommandInteractionDataSubcommandGroupOption,
	APIApplicationCommandInteractionDataSubcommandOption,
} from 'discord-api-types/v10';
import type { SupportedInteraction } from '../discord/protocol';

/** ボタン等の custom_id は `act:<actionId>:<arg>`。パラメータ本体は台帳側に持たせる。 */
export const COMPONENT_ID_PREFIX = 'act';

export type ResolvedInteraction =
	| { kind: 'action'; actionId: string; input: Record<string, unknown> }
	| { kind: 'pending'; verb: 'approve' | 'deny'; pendingId: string };

export class InteractionResolutionError extends Error {
	constructor(message: string) {
		super(message);
		this.name = 'InteractionResolutionError';
	}
}

export function encodeComponentId(actionId: string, arg: string): string {
	return `${COMPONENT_ID_PREFIX}:${actionId}:${arg}`;
}

type SubCommandOption = APIApplicationCommandInteractionDataSubcommandOption | APIApplicationCommandInteractionDataSubcommandGroupOption;

function isSubCommand(option: APIApplicationCommandInteractionDataOption): option is SubCommandOption {
	return option.type === ApplicationCommandOptionType.Subcommand || option.type === ApplicationCommandOptionType.SubcommandGroup;
}

function flattenOptions(options: APIApplicationCommandInteractionDataOption[] | undefined): Record<string, unknown> {
	const input: Record<string, unknown> = {};
	for (const option of options ?? []) {
		if (isSubCommand(option)) continue;
		input[option.name] = option.value;
	}
	return input;
}

export function resolveInteraction(interaction: SupportedInteraction): ResolvedInteraction {
	if (interaction.type === InteractionType.ApplicationCommand) {
		const { name } = interaction.data;
		// options は chat input にしか無い。user/message コマンドは name だけで解決する。
		const options = 'options' in interaction.data ? interaction.data.options : undefined;
		const sub = (options ?? []).find((option) => option.type === ApplicationCommandOptionType.Subcommand);
		if (sub) {
			return { kind: 'action', actionId: `${name}.${sub.name}`, input: flattenOptions(sub.options) };
		}
		return { kind: 'action', actionId: name, input: flattenOptions(options) };
	}

	if (interaction.type === InteractionType.MessageComponent || interaction.type === InteractionType.ModalSubmit) {
		const customId = interaction.data.custom_id;
		const [prefix, actionId, arg] = customId.split(':');
		if (prefix !== COMPONENT_ID_PREFIX || !actionId) {
			throw new InteractionResolutionError(`未知の custom_id: ${customId}`);
		}
		if (actionId === 'pending.approve' || actionId === 'pending.deny') {
			if (!arg) throw new InteractionResolutionError('pending id がない');
			return { kind: 'pending', verb: actionId === 'pending.approve' ? 'approve' : 'deny', pendingId: arg };
		}
		return { kind: 'action', actionId, input: arg ? { id: arg } : {} };
	}

	// 型の上では到達しないが、実行時に想定外の形が来たらここで落とす。
	throw new InteractionResolutionError('未対応の interaction');
}
