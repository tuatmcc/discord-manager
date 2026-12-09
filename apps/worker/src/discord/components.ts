import { ButtonStyle, ComponentType, MessageFlags, SeparatorSpacingSize, TextInputStyle } from 'discord-api-types/v10';
import type {
	APIActionRowComponent,
	APIButtonComponentWithCustomId,
	APIComponentInContainer,
	APIComponentInLabel,
	APIComponentInMessageActionRow,
	APIContainerComponent,
	APILabelComponent,
	APIMessageTopLevelComponent,
	APIModalInteractionResponseCallbackComponent,
	APIModalInteractionResponseCallbackData,
	APISelectMenuOption,
	APISeparatorComponent,
	APIStringSelectComponent,
	APITextDisplayComponent,
	APITextInputComponent,
} from 'discord-api-types/v10';

/**
 * Components v2 のビルダー。
 *
 * Discord 側の制約をここで守る（守らないと 400 で落ちる）:
 * - `IS_COMPONENTS_V2` を付けたメッセージは content / embeds が使えず、Text Display だけが本文になる
 * - 1メッセージあたり最大 40 コンポーネント
 * - Text Display は 4000 文字まで
 * - Action Row に入るボタンは 5 個まで
 */

export const MAX_COMPONENTS_PER_MESSAGE = 40;
export const MAX_TEXT_LENGTH = 4000;
export const MAX_BUTTONS_PER_ROW = 5;
export const MAX_MODAL_COMPONENTS = 5;
export const MAX_MODAL_TITLE_LENGTH = 45;
export const MAX_LABEL_LENGTH = 45;
export const MAX_SELECT_OPTIONS = 25;

export type Component = APIMessageTopLevelComponent;
export type ContainerChild = APIComponentInContainer;

export function text(content: string): APITextDisplayComponent {
	return { type: ComponentType.TextDisplay, content };
}

export function separator(spacing: SeparatorSpacingSize = SeparatorSpacingSize.Small): APISeparatorComponent {
	return { type: ComponentType.Separator, divider: true, spacing };
}

export function container(components: ContainerChild[], accentColor?: number): APIContainerComponent {
	return accentColor === undefined
		? { type: ComponentType.Container, components }
		: { type: ComponentType.Container, components, accent_color: accentColor };
}

export function actionRow(components: APIComponentInMessageActionRow[]): APIActionRowComponent<APIComponentInMessageActionRow> {
	return { type: ComponentType.ActionRow, components };
}

export function textButton(
	customId: string,
	label: string,
	style: APIButtonComponentWithCustomId['style'] = ButtonStyle.Secondary,
	disabled = false,
): APIButtonComponentWithCustomId {
	return { type: ComponentType.Button, style, label, custom_id: customId, disabled };
}

/** deferred した interaction の応答を編集する payload。 */
export type V2Message = {
	flags: number;
	components: Component[];
	allowed_mentions: { parse: [] };
};

export function v2Message(components: Component[], options: { ephemeral?: boolean } = {}): V2Message {
	assertWithinLimits(components);
	return {
		flags: MessageFlags.IsComponentsV2 | (options.ephemeral ? MessageFlags.Ephemeral : 0),
		components,
		allowed_mentions: { parse: [] },
	};
}

/**
 * コンポーネントから素のテキストを取り出す。
 * Components v2 を送れない状況（フォールバック）で content として使う。
 */
type AnyComponent = { type: number; content?: string; components?: AnyComponent[] };

export function plainText(components: readonly AnyComponent[]): string {
	const lines: string[] = [];
	const walk = (list: readonly AnyComponent[]) => {
		for (const component of list) {
			if (component.type === ComponentType.TextDisplay) {
				lines.push(component.content ?? '');
			} else if (component.type === ComponentType.Separator) {
				lines.push('');
			} else if (component.components) {
				walk(component.components);
			}
		}
	};
	walk(components);
	return truncate(lines.join('\n').trim());
}

/** 長い一覧を Text Display に収める。 */
export function truncate(value: string, limit = MAX_TEXT_LENGTH): string {
	return value.length <= limit ? value : `${value.slice(0, limit - 1)}…`;
}

function assertWithinLimits(components: (Component | ContainerChild)[]): void {
	let count = 0;
	const walk = (list: (Component | ContainerChild)[]) => {
		for (const component of list) {
			count += 1;
			if (count > MAX_COMPONENTS_PER_MESSAGE) {
				throw new Error(`components v2: more than ${MAX_COMPONENTS_PER_MESSAGE} components`);
			}
			if (component.type === ComponentType.TextDisplay && component.content.length > MAX_TEXT_LENGTH) {
				throw new Error(`components v2: text display exceeds ${MAX_TEXT_LENGTH} characters`);
			}
			if (component.type === ComponentType.ActionRow && component.components.length > MAX_BUTTONS_PER_ROW) {
				throw new Error(`components v2: an action row holds at most ${MAX_BUTTONS_PER_ROW} buttons`);
			}
			if (component.type === ComponentType.Container) walk(component.components);
		}
	};
	walk(components);
}

/** モーダルの1行（Action Row に Text Input を1つ入れる）。既存のモーダルとの互換用。 */
export function modalRow(input: APITextInputComponent): APIActionRowComponent<APITextInputComponent> {
	return { type: ComponentType.ActionRow, components: [input] };
}

export function modalTextInput(params: {
	customId: string;
	/** Label の中で使うときは省略する（Text Input 側の label は非推奨）。 */
	label?: string;
	style?: TextInputStyle;
	required?: boolean;
	placeholder?: string;
	value?: string;
	minLength?: number;
	maxLength?: number;
}): APITextInputComponent {
	return {
		type: ComponentType.TextInput,
		custom_id: params.customId,
		style: params.style ?? TextInputStyle.Short,
		required: params.required ?? false,
		...(params.label === undefined ? {} : { label: params.label }),
		...(params.placeholder === undefined ? {} : { placeholder: params.placeholder }),
		...(params.value === undefined ? {} : { value: params.value }),
		...(params.minLength === undefined ? {} : { min_length: params.minLength }),
		...(params.maxLength === undefined ? {} : { max_length: params.maxLength }),
	};
}

/** モーダルの Label。Text Input だけでなく String Select も包める。 */
export function modalLabel(label: string, component: APIComponentInLabel, description?: string): APILabelComponent {
	if (label.length > MAX_LABEL_LENGTH) {
		throw new Error(`modal label exceeds ${MAX_LABEL_LENGTH} characters`);
	}
	return {
		type: ComponentType.Label,
		label,
		...(description === undefined ? {} : { description }),
		component,
	};
}

export function modalStringSelect(params: {
	customId: string;
	options: APISelectMenuOption[];
	required?: boolean;
	placeholder?: string;
	minValues?: number;
	maxValues?: number;
}): APIStringSelectComponent {
	if (params.options.length < 1 || params.options.length > MAX_SELECT_OPTIONS) {
		throw new Error(`modal select: options must be between 1 and ${MAX_SELECT_OPTIONS}`);
	}
	return {
		type: ComponentType.StringSelect,
		custom_id: params.customId,
		options: params.options,
		required: params.required ?? false,
		...(params.placeholder === undefined ? {} : { placeholder: params.placeholder }),
		...(params.minValues === undefined ? {} : { min_values: params.minValues }),
		...(params.maxValues === undefined ? {} : { max_values: params.maxValues }),
	};
}

export function modal(
	customId: string,
	title: string,
	components: APIModalInteractionResponseCallbackComponent[],
): APIModalInteractionResponseCallbackData {
	if (customId.length < 1 || customId.length > 100) {
		throw new Error('modal custom_id must be between 1 and 100 characters');
	}
	if (title.length < 1 || title.length > MAX_MODAL_TITLE_LENGTH) {
		throw new Error(`modal title must be between 1 and ${MAX_MODAL_TITLE_LENGTH} characters`);
	}
	if (components.length < 1 || components.length > MAX_MODAL_COMPONENTS) {
		throw new Error(`modal must have between 1 and ${MAX_MODAL_COMPONENTS} components`);
	}
	return { custom_id: customId, title, components };
}
