import { MessageFlags } from './protocol';

/**
 * Components v2 のビルダー。
 *
 * Discord 側の制約をここで守る（守らないと 400 で落ちる）:
 * - `IS_COMPONENTS_V2` を付けたメッセージは content / embeds が使えず、Text Display だけが本文になる
 * - 1メッセージあたり最大 40 コンポーネント
 * - Text Display は 4000 文字まで
 * - Action Row に入るボタンは 5 個まで
 */

export const ComponentType = {
	ActionRow: 1,
	Button: 2,
	TextDisplay: 10,
	Separator: 14,
	Container: 17,
} as const;

export const ButtonStyle = {
	Primary: 1,
	Secondary: 2,
	Success: 3,
	Danger: 4,
	Link: 5,
} as const;

export type TextDisplay = { type: typeof ComponentType.TextDisplay; content: string };
export type Separator = { type: typeof ComponentType.Separator; divider: boolean; spacing: 1 | 2 };
export type Button = {
	type: typeof ComponentType.Button;
	style: number;
	label: string;
	custom_id?: string;
	url?: string;
	disabled?: boolean;
};
export type ActionRow = { type: typeof ComponentType.ActionRow; components: Button[] };
export type Container = { type: typeof ComponentType.Container; components: Component[]; accent_color?: number };

export type Component = TextDisplay | Separator | ActionRow | Container;

export const MAX_COMPONENTS_PER_MESSAGE = 40;
export const MAX_TEXT_LENGTH = 4000;
export const MAX_BUTTONS_PER_ROW = 5;

export function text(content: string): TextDisplay {
	return { type: ComponentType.TextDisplay, content };
}

export function separator(): Separator {
	return { type: ComponentType.Separator, divider: true, spacing: 1 };
}

export function container(components: Component[], accentColor?: number): Container {
	return accentColor === undefined
		? { type: ComponentType.Container, components }
		: { type: ComponentType.Container, components, accent_color: accentColor };
}

export function actionRow(components: Button[]): ActionRow {
	return { type: ComponentType.ActionRow, components };
}

export function textButton(customId: string, label: string, style: number = ButtonStyle.Secondary, disabled = false): Button {
	return { type: ComponentType.Button, style, label, custom_id: customId, disabled };
}

export type V2Message = {
	flags: number;
	components: Component[];
	allowed_mentions: { parse: [] };
};

/** Components v2 のメッセージ payload。制約違反は送信前に落とす。 */
export function v2Message(components: Component[], options: { ephemeral?: boolean } = {}): V2Message {
	assertWithinLimits(components);
	return {
		flags: MessageFlags.IsComponentsV2 | (options.ephemeral ? MessageFlags.Ephemeral : 0),
		components,
		allowed_mentions: { parse: [] },
	};
}

function assertWithinLimits(components: Component[]): void {
	let count = 0;
	const walk = (list: Component[]) => {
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

/** 長い一覧を Text Display に収める。 */
export function truncate(value: string, limit = MAX_TEXT_LENGTH): string {
	return value.length <= limit ? value : `${value.slice(0, limit - 1)}…`;
}
