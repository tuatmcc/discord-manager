import { z } from 'zod';
import { ButtonStyle } from 'discord-api-types/v10';
import { defineAction } from './registry';
import { actionRow, container, linkButton, separator, text, textButton } from '../discord/components';
import { encodeComponentId } from '../discord/component-id';
import type { Reply } from './types';

/** Web フォームのパス。dashboard の `/apply` が処理する。 */
export const APPLY_PATH = '/apply';

export const memberApply = defineAction({
	id: 'member.apply',
	description: '入部申請の Web フォームの URL を返す',
	guidance: '副作用はない。入部申請フォーム（認可用）の URL を返すだけ。申請の提出・登録はこの操作では行わない。',
	permission: 'member',
	surfaces: { discord: true },
	readOnly: true,
	input: z.object({}),
	async run(ctx) {
		const origin = ctx.origin ?? 'https://discord-manager.tuatmcc-com.workers.dev';
		const url = `${origin}${APPLY_PATH}`;
		return {
			kind: 'reply',
			components: [
				container([
					text(
						[
							'入部申請は Web フォームで受け付けています。Discord でログインすると、そのまま回答できます。',
							`${url}`,
							'送信すると管理者の承認待ちになります。承認されると登録され、学年ロールが付きます。',
						].join('\n'),
					),
					actionRow([linkButton(url, '入部フォームを開く')]),
				]),
				separator(),
			],
		};
	},
});

export const memberPending = defineAction({
	id: 'member.pending',
	description: '承認待ちの申請を一覧する',
	guidance: '開いている承認待ちを一覧する（表示は最大4件まで）。承認・却下はこの操作では行わない。',
	permission: 'admin',
	surfaces: { discord: true, mcp: true },
	readOnly: true,
	input: z.object({}),
	async run(ctx) {
		const pending = await ctx.store.listPending('open');
		const data = {
			count: pending.length,
			pending: pending.map((item) => ({
				id: item.id,
				summary: item.summary.split('\n')[0] ?? item.summary,
				requestedBy: item.requestedBy,
			})),
		};
		if (pending.length === 0) {
			return { kind: 'reply', components: [container([text('承認待ちの申請はありません。')]), separator()], data } satisfies Reply;
		}

		const shown = pending.slice(0, 4);
		const lines = [`**承認待ち ${pending.length} 件**`];
		for (const item of shown) {
			lines.push(`- \`${item.id}\` ${item.summary.split('\n')[0]}（申請者 <@${item.requestedBy}>）`);
		}
		if (pending.length > shown.length) lines.push(`…ほか ${pending.length - shown.length} 件`);

		const buttons = shown.map((item) =>
			textButton(encodeComponentId('pending.approve', item.id), `承認 ${item.id.slice(-4)}`, ButtonStyle.Success),
		);
		return {
			kind: 'reply',
			components: [container([text(lines.join('\n'))]), separator(), ...(buttons.length > 0 ? [actionRow(buttons)] : [])],
			data,
		};
	},
});
