import { z } from 'zod';
import { ButtonStyle, ComponentType } from 'discord-api-types/v10';
import type { APIButtonComponentWithURL } from 'discord-api-types/v10';
import { defineAction } from './registry';
import { actionRow, container, separator, text, textButton } from '../discord/components';
import { encodeComponentId } from '../interactions/resolve';
import type { Reply } from './types';

/**
 * 入部申請の導線。
 *
 * フォームは dashboard の Web フォーム（Discord OAuth で本人を特定）に移した。
 * Discord 側は、その URL を ephemeral で返すだけ。
 * 送信内容は承認待ちに積まれ、承認されると `member.register.execute` が台帳に反映する。
 */

/** Web フォームのパス。dashboard の `/apply` が受ける。 */
export const APPLY_PATH = '/apply';

function linkButton(url: string, label: string): APIButtonComponentWithURL {
	return { type: ComponentType.Button, style: ButtonStyle.Link, url, label };
}

function reply(body: string, components: ReturnType<typeof container>[] = []): Reply {
	return { kind: 'reply', components: components.length > 0 ? components : [container([text(body)]), separator()] };
}

export const memberApply = defineAction({
	id: 'member.apply',
	description: '入部申請の Web フォームの URL を出す',
	permission: 'member',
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
							'入部申請は Web フォームで受け付けている。Discord でログインすると、そのまま回答できる。',
							`${url}`,
							'送信すると管理者の承認待ちに入る。承認されると台帳に登録され、学年ロールが付く。',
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
	llm: true,
	description: '承認待ちの申請を一覧する',
	permission: 'admin',
	input: z.object({}),
	async run(ctx) {
		const pending = await ctx.ledger.listPending('open');
		if (pending.length === 0) return reply('承認待ちの申請は無い。');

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
		};
	},
});
