import { ApplicationCommandOptionType, InteractionType, type Interaction } from '../discord/protocol';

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

type RawOption = { type?: number; name?: string; value?: unknown; options?: RawOption[] };

function flattenOptions(options: RawOption[] | undefined): Record<string, unknown> {
	const input: Record<string, unknown> = {};
	for (const option of options ?? []) {
		if (!option.name) continue;
		if (option.type === ApplicationCommandOptionType.SubCommand || option.type === ApplicationCommandOptionType.SubCommandGroup) {
			continue;
		}
		input[option.name] = option.value;
	}
	return input;
}

function findSubCommand(options: RawOption[] | undefined): RawOption | undefined {
	return (options ?? []).find((option) => option.type === ApplicationCommandOptionType.SubCommand);
}

export function resolveInteraction(interaction: Interaction): ResolvedInteraction {
	const data = interaction.data;

	if (interaction.type === InteractionType.ApplicationCommand) {
		const name = typeof data?.name === 'string' ? data.name : undefined;
		if (!name) throw new InteractionResolutionError('command name がない');
		const sub = findSubCommand(data?.options as RawOption[] | undefined);
		if (sub?.name) {
			return { kind: 'action', actionId: `${name}.${sub.name}`, input: flattenOptions(sub.options) };
		}
		return { kind: 'action', actionId: name, input: flattenOptions(data?.options as RawOption[] | undefined) };
	}

	if (interaction.type === InteractionType.MessageComponent || interaction.type === InteractionType.ModalSubmit) {
		const customId = typeof data?.custom_id === 'string' ? data.custom_id : undefined;
		if (!customId) throw new InteractionResolutionError('custom_id がない');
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

	throw new InteractionResolutionError(`未対応の interaction type: ${interaction.type}`);
}
