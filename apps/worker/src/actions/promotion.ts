import { z } from 'zod';
import { defineAction } from './registry';
import { container, modal, modalLabel, modalStringSelect, modalTextInput, separator, text, truncate } from '../discord/components';
import { GRADE_OPTIONS, gradeLabel, normalizeGrade, OB_OG_GRADE } from '../agent/grade';
import { encodeComponentId } from '../interactions/resolve';
import type { PendingField, PromotionChoice } from '../agent/types';
import type { Reply } from './types';

/**
 * 4月の進級確認の回答。
 *
 * DM のボタン（進級 / 据え置き / 卒業）はその場で学年を更新する。
 * 「その他」はモーダルで希望学年と理由を受け、管理者の承認待ちに積む。
 */

const snowflake = z.string().regex(/^\d{17,20}$/, 'Discord のユーザー ID を渡す');
const GRADE_VALUES = GRADE_OPTIONS.map((option) => option.value);

function reply(body: string): Reply {
	return { kind: 'reply', components: [container([text(truncate(body))]), separator()] };
}

export const promotionAnswer = defineAction({
	id: 'promotion.answer',
	description: '進級確認に回答する（進級・据え置き・進学・卒業・退部）',
	permission: 'member',
	input: z.object({ id: z.string().regex(/^\d{4}:(advance|stay|graduate|doctor|leave)$/, '回答の形式が不正') }),
	async run(ctx, input) {
		const [yearRaw, rawChoice] = input.id.split(':') as [string, PromotionChoice];
		const fiscalYear = Number(yearRaw);
		const choice = rawChoice;

		const result = await ctx.ledger.answerPromotion(fiscalYear, ctx.actor.id, choice);
		if (!result.ok) {
			const messages: Record<typeof result.reason, string> = {
				closed: 'この進級確認は終了している。学年を変えたいときは管理者に伝えてくれ。',
				deadline: '回答期限を過ぎている（据え置きで締め切った）。変えたいときは管理者に伝えてくれ。',
				answered: 'すでに回答している。変えたいときは管理者に伝えてくれ。',
				'not-target': 'この進級確認の対象ではない（OB/OG・学年不明・退部済みなど）。',
				'unknown-grade': '台帳の学年が分からないので進級できない。管理者に伝えてくれ。',
				invalid: 'この選択は今の学年では使えない。管理者に伝えてくれ。',
			};
			return reply(messages[result.reason]);
		}

		let queued = 0;
		try {
			queued = (await ctx.ledger.syncMemberRoles(ctx.actor.id)).queued;
		} catch (error) {
			console.error('role sync failed after promotion', { discordId: ctx.actor.id, error: String(error) });
		}
		await ctx.ledger.recordAudit({
			actorId: ctx.actor.id,
			action: 'member.promotion.answer',
			target: String(result.gradeTo),
			detail: { fiscalYear, choice, gradeFrom: result.gradeFrom },
		});

		const head =
			result.status === 'left'
				? `**退部**として受け付けた（${fiscalYear}年度）。また戻ってきたら \`/member apply\` で。`
				: `**${fiscalYear}年度: ${gradeLabel(result.gradeTo)}** として受け付けた。`;
		const reason =
			result.note === '卒業'
				? '卒業おめでとう。OB・OG として台帳に残す。'
				: result.note === '博士後期へ進学'
					? '博士後期へ進学おめでとう。OB・OG として台帳に残す。'
					: result.note === '大学院に進学'
						? '修士1年として受け付けた。'
						: choice === 'stay'
							? '据え置きで受け付けた。'
							: '';
		return reply(
			[head, reason, result.status === 'left' ? '学年ロールを外す。' : '', queued > 0 ? `学年ロール: ${queued} 件をキューに積んだ。` : '']
				.filter(Boolean)
				.join('\n'),
		);
	},
});

/** 「その他」の入力モーダル。 */
export function promotionOtherModal(fiscalYear: number): ReturnType<typeof modal> {
	return modal(encodeComponentId('promotion.other.submit', String(fiscalYear)), '進級の確認（その他）', [
		modalLabel(
			'今年度の学年',
			modalStringSelect({
				customId: 'grade',
				options: GRADE_OPTIONS,
				placeholder: '選ぶ',
				required: true,
			}),
		),
		modalLabel('理由・補足（任意）', modalTextInput({ customId: 'note', maxLength: 500, placeholder: '事情があれば書いてくれ' })),
	]);
}

export const promotionOther = defineAction({
	id: 'promotion.other',
	description: '進級確認に「その他」で回答する',
	permission: 'member',
	response: 'modal',
	input: z.object({ id: z.string().regex(/^\d{4}$/, '年度の形式が不正') }),
	async run(_ctx, input) {
		// 3秒以内にモーダルを返す。期限や回答済みは送信時に判定する。
		return { kind: 'modal', modal: promotionOtherModal(Number(input.id)) };
	},
});

export const promotionOtherSubmit = defineAction({
	id: 'promotion.other.submit',
	description: '「その他」の回答を受け付ける',
	permission: 'member',
	input: z.object({
		id: z.string().regex(/^\d{4}$/, '年度の形式が不正'),
		grade: z.string().refine((value) => GRADE_VALUES.includes(value), '学年の選択肢が不正'),
		note: z.preprocess(
			(value) => (typeof value === 'string' && value.trim() === '' ? undefined : value),
			z.string().trim().max(500).optional(),
		),
	}),
	async run(ctx, input) {
		const fiscalYear = Number(input.id);
		const grade = normalizeGrade(Number(input.grade));

		const accepted = await ctx.ledger.markPromotionOther(fiscalYear, ctx.actor.id, input.note ?? '');
		if (!accepted) {
			return reply('この進級確認は終了しているか、すでに回答済み。変えたいときは管理者に伝えてくれ。');
		}

		const member = await ctx.ledger.getMember(ctx.actor.id);
		const fields: PendingField[] = [
			{ label: '対象', value: `<@${ctx.actor.id}>` },
			{ label: '年度', value: `${fiscalYear}年度` },
			{ label: '現在', value: member?.grade == null ? '学年不明' : gradeLabel(member.grade) },
			{ label: '希望', value: gradeLabel(grade), emphasis: true },
			...(input.note === undefined ? [] : [{ label: '理由・補足', value: input.note }]),
		];
		return {
			kind: 'pending',
			actionId: 'member.promotion.apply',
			input: {
				user: ctx.actor.id,
				fiscal_year: fiscalYear,
				grade,
				...(input.note === undefined ? {} : { note: input.note }),
			},
			summary: [`**進級確認のその他（${fiscalYear}年度）**`, ...fields.map((field) => `${field.label}: ${field.value}`)].join('\n'),
			fields,
		};
	},
});

export const memberPromotionApply = defineAction({
	id: 'member.promotion.apply',
	description: '「その他」の回答を承認して学年を反映する',
	permission: 'admin',
	input: z.object({
		user: snowflake,
		fiscal_year: z.coerce.number().int().min(2000).max(2100),
		grade: z.coerce.number().int().min(1).max(10),
		note: z.preprocess(
			(value) => (typeof value === 'string' && value.trim() === '' ? undefined : value),
			z.string().trim().max(500).optional(),
		),
	}),
	async run(ctx, input) {
		const grade = normalizeGrade(input.grade);
		const member = await ctx.ledger.applyPromotionGrade(input.user, input.fiscal_year, grade, input.note ?? null);
		if (!member) return reply(`<@${input.user}> は台帳にいない。`);

		let queued = 0;
		try {
			queued = (await ctx.ledger.syncMemberRoles(input.user)).queued;
		} catch (error) {
			console.error('role sync failed after promotion apply', { discordId: input.user, error: String(error) });
		}
		await ctx.ledger.recordAudit({
			actorId: ctx.actor.id,
			action: 'member.promotion.apply',
			target: input.user,
			detail: { fiscalYear: input.fiscal_year, grade, note: input.note ?? null },
		});

		return reply(
			[
				`<@${input.user}> を **${gradeLabel(grade)}** にした（${input.fiscal_year}年度）。`,
				grade === OB_OG_GRADE ? '卒業として退部扱いにした。' : '',
				queued > 0 ? `学年ロール: ${queued} 件をキューに積んだ。` : '',
			]
				.filter(Boolean)
				.join('\n'),
		);
	},
});
