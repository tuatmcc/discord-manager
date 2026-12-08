import { ButtonStyle, ComponentType, MessageFlags, SeparatorSpacingSize, TextInputStyle } from 'discord-api-types/v10';
import type {
	APIActionRowComponent,
	APIButtonComponentWithCustomId,
	APIComponentInContainer,
	APIComponentInMessageActionRow,
	APIContainerComponent,
	APIMessageTopLevelComponent,
	APIModalInteractionResponseCallbackComponent,
	APIModalInteractionResponseCallbackData,
	APITextInputComponent,
	APISeparatorComponent,
	APITextDisplayComponent,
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

/** モーダルの1行（Action Row に Text Input を1つ入れる）。 */
export function modalRow(input: APITextInputComponent): APIActionRowComponent<APITextInputComponent> {
	return { type: ComponentType.ActionRow, components: [input] };
}

export function modalTextInput(params: {
	customId: string;
	label: string;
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
		label: params.label,
		style: params.style ?? TextInputStyle.Short,
		required: params.required ?? false,
		...(params.placeholder === undefined ? {} : { placeholder: params.placeholder }),
		...(params.value === undefined ? {} : { value: params.value }),
		...(params.minLength === undefined ? {} : { min_length: params.minLength }),
		...(params.maxLength === undefined ? {} : { max_length: params.maxLength }),
	};
}

export function modal(
	customId: string,
	title: string,
	rows: APIModalInteractionResponseCallbackComponent[],
): APIModalInteractionResponseCallbackData {
	return { custom_id: customId, title, components: rows };
}
