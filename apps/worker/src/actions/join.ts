import { z } from 'zod';
import { ButtonStyle } from 'discord-api-types/v10';
import { defineAction } from './registry';
import { actionRow, container, linkButton, separator, text, textButton, truncate, type ContainerChild } from '../discord/components';
import { encodeComponentId } from '../discord/component-id';
import { pendingDetailFields, pendingTitle } from '../discord/pending-presentation';
import { ACTION_IDS, PENDING_APPROVE_COMPONENT_ID, PENDING_DENY_COMPONENT_ID } from './ids';
import type { Reply } from './types';

export const APPLY_PATH = '/apply';

export const memberApply = defineAction({
	id: ACTION_IDS.memberApply,
	description: '入部申請の Web フォームの URL を返す',
	guidance: '副作用はない。入部申請フォーム（認可用）の URL を返すだけ。申請の提出・登録はこの操作では行わない。',
	permission: 'member',
	surfaces: { discord: true },
	readOnly: true,
	input: z.object({}),
	async run(ctx) {
		if (ctx.origin === undefined) {
			return {
				kind: 'error',
				code: 'invalid',
				components: [container([text('入部フォームの URL を組み立てられません。')]), separator()],
			};
		}
		const url = `${ctx.origin}${APPLY_PATH}`;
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
	id: ACTION_IDS.memberPending,
	description: '承認待ちの申請を一覧する',
	guidance:
		'開いている承認待ちを一覧する（表示は最大4件まで）。data.pending には全件の id・actionId・fields・期限などを返す。' +
		'承認・却下・通知の再送はこの操作では行わず、pending.approve / pending.deny / pending.notify を使う。',
	permission: 'admin',
	surfaces: { mcp: true },
	readOnly: true,
	input: z.object({}),
	async run(ctx) {
		const pending = await ctx.store.listPending('open');
		const data = {
			count: pending.length,
			pending: pending.map((item) => ({
				id: item.id,
				actionId: item.actionId,
				summary: item.summary.split('\n')[0] ?? item.summary,
				fields: item.fields,
				requestedBy: item.requestedBy,
				requestedAt: item.requestedAt,
				expiresAt: item.expiresAt,
			})),
		};
		if (pending.length === 0) {
			return { kind: 'reply', components: [container([text('承認待ちの申請はありません。')]), separator()], data } satisfies Reply;
		}

		const shown = pending.slice(0, 4);
		const multiple = pending.length > 1;
		const children: ContainerChild[] = [text(`**承認待ち ${pending.length} 件**`), separator()];
		shown.forEach((item, index) => {
			if (index > 0) children.push(separator());
			const lines = [`**${multiple ? `${index + 1}. ` : ''}${pendingTitle(item)}**`];
			for (const field of pendingDetailFields(item)) {
				lines.push(`${field.label}: ${field.emphasis ? `⚠️ ${field.value}` : field.value}`);
			}
			children.push(text(truncate(lines.join('\n'))));
			const suffix = multiple ? ` #${index + 1}` : '';
			children.push(
				actionRow([
					textButton(encodeComponentId(PENDING_APPROVE_COMPONENT_ID, item.id), `承認${suffix}`, ButtonStyle.Success),
					textButton(encodeComponentId(PENDING_DENY_COMPONENT_ID, item.id), `却下${suffix}`, ButtonStyle.Danger),
				]),
			);
		});
		if (pending.length > shown.length) children.push(text(`…ほか ${pending.length - shown.length} 件`));
		children.push(separator(), text('承認すると実行します。内容を確認してから押してください。'));
		return {
			kind: 'reply',
			components: [container(children)],
			data,
		};
	},
});
