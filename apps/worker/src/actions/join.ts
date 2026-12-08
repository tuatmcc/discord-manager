import { z } from 'zod';
import { ButtonStyle } from 'discord-api-types/v10';
import { defineAction } from './registry';
import { actionRow, container, modal, modalRow, modalTextInput, separator, text, textButton, truncate } from '../discord/components';
import { encodeComponentId } from '../interactions/resolve';
import type { Reply } from './types';

/**
 * 入部フロー。
 *
 * `/member apply` でモーダルを開き、送信内容を「承認待ち」に積む。承認されると
 * `member.register` が（承認者の権限で）走り、学年ロールはロールキューに積まれる。
 * ギルドへの通知はまだ行わない（承認は `/member pending` から拾う）。
 */

const MODAL_ID = 'act:member.submit:';

function reply(body: string): Reply {
	return { kind: 'reply', components: [container([text(truncate(body))]), separator()] };
}

export function joinModal(): ReturnType<typeof modal> {
	return modal(MODAL_ID, '入部申請', [
		modalRow(
			modalTextInput({
				customId: 'display_name',
				label: 'ハンドルネーム（部内での表示名）',
				required: true,
				maxLength: 100,
			}),
		),
		modalRow(
			modalTextInput({
				customId: 'enrolled_year',
				label: '入学年度（西暦4桁）',
				required: true,
				placeholder: '2026',
				minLength: 4,
				maxLength: 4,
			}),
		),
		modalRow(modalTextInput({ customId: 'full_name', label: '本名（任意・個人情報）', maxLength: 100 })),
		modalRow(modalTextInput({ customId: 'student_id', label: '学籍番号（任意・個人情報）', maxLength: 50 })),
		modalRow(
			modalTextInput({
				customId: 'consent',
				label: '個人情報の取り扱いに同意する（はい/いいえ）',
				required: true,
				placeholder: 'はい',
				maxLength: 10,
			}),
		),
	]);
}

export const memberApply = defineAction({
	id: 'member.apply',
	description: '入部を申請する',
	permission: 'member',
	response: 'modal',
	input: z.object({}),
	async run(ctx) {
		// すでに部員ならモーダルを出さずに説明する（I/O はここでは増やさない）。
		const existing = await ctx.ledger.getMember(ctx.actor.id);
		if (existing?.status === 'active') {
			return reply(`<@${ctx.actor.id}> はすでに部員として登録されている。変更は管理者に伝えてくれ。`);
		}
		return { kind: 'modal', modal: joinModal() };
	},
});

export const memberSubmit = defineAction({
	id: 'member.submit',
	description: '入部申請の送信を受け付ける',
	permission: 'member',
	input: z.object({
		display_name: z.string().trim().min(1).max(100),
		enrolled_year: z.coerce.number().int().min(2000).max(2100),
		full_name: z.string().trim().max(100).optional(),
		student_id: z.string().trim().max(50).optional(),
		consent: z.string(),
	}),
	async run(ctx, input) {
		if (!['はい', 'yes', 'true', '同意'].includes(input.consent.trim().toLowerCase())) {
			return reply('個人情報の取り扱いへの同意が必要。`はい` と書いて送り直してくれ。');
		}

		const existing = await ctx.ledger.getMember(ctx.actor.id);
		if (existing?.status === 'active') {
			return reply('すでに部員として登録されている。内容の変更は管理者に伝えてくれ。');
		}

		const profile = [input.full_name ? '本名' : null, input.student_id ? '学籍番号' : null].filter(Boolean).join(' / ');
		const summary = [
			`入部申請: <@${ctx.actor.id}>`,
			`表示名: ${input.display_name}`,
			`入学年度: ${input.enrolled_year}`,
			profile ? `個人情報: ${profile}` : '個人情報: なし',
		].join('\n');

		return {
			kind: 'pending',
			actionId: 'member.register',
			input: {
				user: ctx.actor.id,
				display_name: input.display_name,
				enrolled_year: input.enrolled_year,
				...(input.full_name ? { full_name: input.full_name } : {}),
				...(input.student_id ? { student_id: input.student_id } : {}),
				activate: true,
			},
			summary,
		};
	},
});

export const memberPending = defineAction({
	id: 'member.pending',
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
