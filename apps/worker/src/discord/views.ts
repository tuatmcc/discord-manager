import { ComponentType } from 'discord-api-types/v10';
import type {
	APIComponentInMessageActionRow,
	APISectionAccessoryComponent,
	APISectionComponent,
	APITextDisplayComponent,
} from 'discord-api-types/v10';
import type { PendingField } from '../domain/types';
import { actionRow, container, separator, text, type Component, type ContainerChild } from './components';

export function section(components: APITextDisplayComponent[], accessory: APISectionAccessoryComponent): APISectionComponent {
	return { type: ComponentType.Section, components, accessory };
}

export type DetailViewParams = {
	title: string;
	description?: string;
	fields?: readonly PendingField[];
	/** 項目を「ラベル: 値」の1行で並べる。未指定ならラベルの下に値を置く。 */
	inlineFields?: boolean;
	footer?: string;
	buttons?: APIComponentInMessageActionRow[];
};

export function detailView(params: DetailViewParams): Component[] {
	const children: ContainerChild[] = [text(`**${params.title}**`), separator()];
	if (params.description) children.push(text(params.description));
	for (const field of params.fields ?? []) {
		const value = field.emphasis ? `⚠️ **${field.value}**` : field.value;
		children.push(text(params.inlineFields ? `**${field.label}**: ${value}` : `**${field.label}**\n${value}`));
	}
	if (params.footer) {
		children.push(separator(), text(params.footer));
	}
	if (params.buttons && params.buttons.length > 0) children.push(actionRow(params.buttons));
	return [container(children)];
}
