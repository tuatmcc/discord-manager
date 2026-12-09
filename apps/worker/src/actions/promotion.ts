import { z } from 'zod';
import { defineAction } from './registry';
import { logError } from '../errors';
import { container, modal, modalLabel, modalStringSelect, modalTextInput, separator, text, truncate } from '../discord/components';
import { assertKnownGrade, GRADE_OPTIONS, gradeLabel, OB_OG_GRADE } from '../agent/grade';
import { isPlausibleCorrection, isPromotionTarget } from '../agent/promotion';
import { encodeComponentId } from '../interactions/resolve';
import type { PendingField, PromotionChoice } from '../agent/types';
import type { Reply } from './types';

/**
 * 4月の進級確認の回答。
 *
 * DM では来年度の学年をこちらで計算して提示し、正しいかを確認する。
 * 「合ってる」「留年」「卒業」はその場で反映し、
 * 「違う」はモーダルで学年（＋理由）を受け、留年・計算どおりの進級・OB/OG は反映、
 * それ以外や自由記述付きは管理者の承認待ちに積む。
 */

const snowflake = z.string().regex(/^\d{17,20}$/, 'Discord のユーザー ID を渡す');
const GRADE_VALUES = GRADE_OPTIONS.map((option) => option.value);

function reply(body: string): Reply {
	return { kind: 'reply', components: [container([text(truncate(body))]), separator()] };
}

const REASON_MESSAGES = {
	closed: 'この進級確認は終了している。学年を変えたいときは管理者に伝えてくれ。',
	deadline: '回答期限を過ぎている（据え置きで締め切った）。変えたいときは管理者に伝えてくれ。',
	answered: 'すでに回答している。変えたいときは管理者に伝えてくれ。',
	'not-target': 'この進級確認の対象ではない（OB/OG・学年不明・退部済みなど）。',
	'unknown-grade': '台帳の学年が分からないので進級できない。管理者に伝えてくれ。',
	invalid: 'この選択は今の学年では使えない。管理者に伝えてくれ。',
} as const;

export const promotionAnswer = defineAction({
	id: 'promotion.answer',
	description: '進級確認に回答する（合ってる・留年・卒業）',
	permission: 'member',
	// 古い DM に残っている `leave` も受けて、台帳を触らずに断る（退部は DM からはできない）。
	input: z.object({ id: z.string().regex(/^\d{4}:(confirm|stay|graduate|leave)$/, '回答の形式が不正') }),
	async run(ctx, input) {
		const [yearRaw, choice] = input.id.split(':') as [string, PromotionChoice];
		const fiscalYear = Number(yearRaw);

		if ((choice as string) === 'leave') {
			return reply(
				'退部はこの DM からはできない。抜けたいときは MCC の Discord サーバーから退出するか、管理者に `/member leave` を頼んでくれ。',
			);
		}

		const result = await ctx.ledger.answerPromotion(fiscalYear, ctx.actor.id, choice);
		if (!result.ok) return reply(REASON_MESSAGES[result.reason]);

		let queued = 0;
		let syncFailure = false;
		try {
			queued = (await ctx.ledger.syncMemberRoles(ctx.actor.id)).queued;
		} catch (error) {
			logError('role sync failed after promotion', error, { discordId: ctx.actor.id });
			syncFailure = true;
		}
		await ctx.ledger.recordAudit({
			actorId: ctx.actor.id,
			action: 'member.promotion.answer',
			target: String(result.gradeTo),
			detail: { fiscalYear, choice, gradeFrom: result.gradeFrom },
		});

		const head = `**${fiscalYear}年度: ${gradeLabel(result.gradeTo)}** として受け付けた。`;
		const reason =
			result.note === '卒業'
				? '卒業おめでとう。OB・OG として台帳に残す。'
				: result.note === '大学院に進学'
					? '修士1年として受け付けた。'
					: result.note === '留年'
						? '留年で受け付けた。'
						: '';
		return reply(
			[
				head,
				reason,
				syncFailure ? '学年ロール: 同期に失敗した（管理者に `/member sync_roles` を頼んでくれ）。' : '',
				queued > 0 ? `学年ロール: ${queued} 件をキューに積んだ。` : '',
			]
				.filter(Boolean)
				.join('\n'),
		);
	},
});

/** 「違う」の入力モーダル。学年を選び、必要なら理由を書いてもらう。 */
export function promotionCorrectModal(fiscalYear: number): ReturnType<typeof modal> {
	return modal(encodeComponentId('promotion.correct.submit', String(fiscalYear)), '来年度の学年を教えてくれ', [
		modalLabel('来年度の学年', modalStringSelect({ customId: 'grade', options: GRADE_OPTIONS, placeholder: '選ぶ', required: true })),
		modalLabel(
			'理由・補足（任意）',
			modalTextInput({ customId: 'note', maxLength: 500, placeholder: '留年・休学・編入など、あれば書いてくれ' }),
		),
	]);
}

export const promotionCorrect = defineAction({
	id: 'promotion.correct',
	description: '進級確認に「違う」で回答する（学年を選ぶ）',
	permission: 'member',
	response: 'modal',
	input: z.object({ id: z.string().regex(/^\d{4}$/, '年度の形式が不正') }),
	async run(_ctx, input) {
		// 3秒以内にモーダルを返す。期限や回答済みは送信時に判定する。
		return { kind: 'modal', modal: promotionCorrectModal(Number(input.id)) };
	},
});

export const promotionCorrectSubmit = defineAction({
	id: 'promotion.correct.submit',
	description: '「違う」の回答を受け付ける',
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
		const grade = assertKnownGrade(Number(input.grade));

		const member = await ctx.ledger.getMember(ctx.actor.id);
		if (!member || member.grade === null) return reply(REASON_MESSAGES['unknown-grade']);
		if (!isPromotionTarget(member.grade)) return reply(REASON_MESSAGES['not-target']);

		// 留年か、計算どおりの進級で、理由も無いなら本人の申告でそのまま反映する。
		if (input.note === undefined && isPlausibleCorrection(member.grade, grade)) {
			const result = await ctx.ledger.correctPromotion(fiscalYear, ctx.actor.id, grade);
			if (!result.ok) return reply(REASON_MESSAGES[result.reason]);

			let queued = 0;
			let syncFailure = false;
			try {
				queued = (await ctx.ledger.syncMemberRoles(ctx.actor.id)).queued;
			} catch (error) {
				logError('role sync failed after promotion correction', error, { discordId: ctx.actor.id });
				syncFailure = true;
			}
			await ctx.ledger.recordAudit({
				actorId: ctx.actor.id,
				action: 'member.promotion.correct',
				target: String(grade),
				detail: { fiscalYear, gradeFrom: member.grade },
			});
			return reply(
				[
					`**${fiscalYear}年度: ${gradeLabel(grade)}** として受け付けた（本人の申告）。`,
					result.note === '卒業' ? '卒業おめでとう。OB・OG として台帳に残す。' : '',
					syncFailure ? '学年ロール: 同期に失敗した（管理者に `/member sync_roles` を頼んでくれ）。' : '',
					queued > 0 ? `学年ロール: ${queued} 件をキューに積んだ。` : '',
				]
					.filter(Boolean)
					.join('\n'),
			);
		}

		const note = input.note ?? '';
		const accepted = await ctx.ledger.markPromotionOther(fiscalYear, ctx.actor.id, note);
		if (!accepted) return reply('この進級確認は終了しているか、すでに回答済み。変えたいときは管理者に伝えてくれ。');

		const fields: PendingField[] = [
			{ label: '対象', value: `<@${ctx.actor.id}>` },
			{ label: '年度', value: `${fiscalYear}年度` },
			{ label: '現在', value: gradeLabel(member.grade) },
			{ label: '申告', value: gradeLabel(grade), emphasis: true },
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
			summary: [`**進級確認の申告（${fiscalYear}年度）**`, ...fields.map((field) => `${field.label}: ${field.value}`)].join('\n'),
			fields,
		};
	},
});

export const memberPromotionApply = defineAction({
	id: 'member.promotion.apply',
	description: '「違う」の申告を承認して学年を反映する',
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
		const grade = assertKnownGrade(input.grade);
		const member = await ctx.ledger.applyPromotionGrade(input.user, input.fiscal_year, grade, input.note ?? null);
		if (!member) return reply(`<@${input.user}> は台帳にいない。`);

		let queued = 0;
		let syncFailure = false;
		try {
			queued = (await ctx.ledger.syncMemberRoles(input.user)).queued;
		} catch (error) {
			logError('role sync failed after promotion apply', error, { discordId: input.user });
			syncFailure = true;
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
				grade === OB_OG_GRADE ? 'OB・OG として台帳に残す。' : '',
				syncFailure ? '学年ロール: 同期に失敗した（`/member sync_roles` でやり直せる）。' : '',
				queued > 0 ? `学年ロール: ${queued} 件をキューに積んだ。` : '',
			]
				.filter(Boolean)
				.join('\n'),
		);
	},
});
