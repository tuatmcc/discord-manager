import { ComponentType } from 'discord-api-types/v10';
import type {
	APIComponentInMessageActionRow,
	APISectionAccessoryComponent,
	APISectionComponent,
	APITextDisplayComponent,
} from 'discord-api-types/v10';
import type { PendingField } from '../domain/types';
import { actionRow, container, separator, text, type Component, type ContainerChild } from './components';

/**
 * 見出しと本文を横に並べる Section。
 *
 * `accessory` は必須。Discord は accessory の無い Section を
 * `BASE_TYPE_REQUIRED` で拒否する（メッセージごと 400 になる）ので省略しない。
 */
export function section(components: APITextDisplayComponent[], accessory: APISectionAccessoryComponent): APISectionComponent {
	return { type: ComponentType.Section, components, accessory };
}

export type DetailViewParams = {
	title: string;
	description?: string;
	fields?: readonly PendingField[];
	footer?: string;
	buttons?: APIComponentInMessageActionRow[];
};

/**
 * 承認待ち・実行結果の共通レイアウト。
 *
 * Container の中に「見出し → 区切り → 項目（Section）→ 区切り → 補足 → ボタン」を並べる。
 * 内部の action id は出さない（利用者には意味が無い）。
 */
export function detailView(params: DetailViewParams): Component[] {
	const children: ContainerChild[] = [text(`**${params.title}**`), separator()];
	if (params.description) children.push(text(params.description));
	for (const field of params.fields ?? []) {
		const value = field.emphasis ? `⚠️ **${field.value}**` : field.value;
		// 項目は TextDisplay で積む。Section は accessory が必須で、無しだと Discord に弾かれる。
		children.push(text(`**${field.label}**\n${value}`));
	}
	if (params.footer) {
		children.push(separator(), text(params.footer));
	}
	if (params.buttons && params.buttons.length > 0) children.push(actionRow(params.buttons));
	return [container(children)];
}
