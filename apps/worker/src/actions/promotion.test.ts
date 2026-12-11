import { describe, expect, it, vi } from 'vitest';
import { ComponentType } from 'discord-api-types/v10';
import type { APILabelComponent } from 'discord-api-types/v10';
import type { GuildStoreApi } from '../guild-store/contract';
import type { Member } from '../domain/types';
import type { DiscordRest } from '../discord/rest';
import { plainText } from '../discord/components';
import type { ActionContext, ActionResult } from './types';
import { memberPromotionApply, promotionAnswer, promotionCorrect, promotionCorrectSubmit } from './promotion';

const ACTOR = '111111111111111111';

function replyText(result: ActionResult): string {
	if (result.kind !== 'reply') throw new Error('reply を期待した');
	return plainText(result.components);
}

function member(grade: number | null): Member {
	return {
		discordId: ACTOR,
		displayName: 'OKAZU',
		status: 'active',
		grade,
		joinedAt: 1,
		approvedAt: 1,
		leftAt: null,
		consentAt: null,
		source: 'command',
		updatedAt: 1,
	};
}

function context(
	options: {
		answer?: Awaited<ReturnType<GuildStoreApi['answerPromotion']>>;
		correct?: Awaited<ReturnType<GuildStoreApi['correctPromotion']>>;
		other?: boolean;
		member?: Member | null;
		syncError?: Error;
	} = {},
) {
	const answerPromotion = vi.fn(async () => options.answer ?? { ok: true as const, gradeFrom: 2, gradeTo: 3, note: null });
	const correctPromotion = vi.fn(async () => options.correct ?? { ok: true as const, gradeFrom: 2, gradeTo: 2 });
	const markPromotionOther = vi.fn(async () => options.other ?? true);
	const getMember = vi.fn(async () => (options.member === undefined ? member(2) : options.member));
	const applyPromotionGrade = vi.fn(async () => options.member ?? member(5));
	const syncMemberRoles = vi.fn(async () => {
		if (options.syncError) throw options.syncError;
		return { queued: 1 };
	});
	const recordAudit = vi.fn(async () => {});
	const guildStore = {
		answerPromotion,
		correctPromotion,
		markPromotionOther,
		getMember,
		applyPromotionGrade,
		syncMemberRoles,
		recordAudit,
	} as unknown as GuildStoreApi;
	const ctx: ActionContext = {
		env: {} as Env,
		guildId: 'g',
		actor: { id: ACTOR, name: 'okazu', isAdmin: false },
		guildStore,
		rest: {} as DiscordRest,
		approval: null,
	};
	return { ctx, answerPromotion, correctPromotion, markPromotionOther, getMember, applyPromotionGrade, syncMemberRoles };
}

describe('promotion.answer（提示どおり）', () => {
	it('合ってるで学年を上げ、ロール同期を積む', async () => {
		const { ctx, answerPromotion, syncMemberRoles } = context();
		const result = await promotionAnswer.run(ctx, { id: '2026:confirm' });
		expect(answerPromotion).toHaveBeenCalledWith(2026, ACTOR, 'confirm');
		expect(syncMemberRoles).toHaveBeenCalledWith(ACTOR);
		expect(replyText(result)).toContain('2026年度: 学部3年');
	});

	it('学部4の合ってるは修士1年として受け付ける', async () => {
		const { ctx } = context({ answer: { ok: true, gradeFrom: 4, gradeTo: 5, note: '大学院に進学' } });
		const body = replyText(await promotionAnswer.run(ctx, { id: '2026:confirm' }));
		expect(body).toContain('2026年度: 修士1年');
		expect(body).toContain('修士1年として受け付けた');
	});

	it('留年は学年そのまま', async () => {
		const { ctx } = context({ answer: { ok: true, gradeFrom: 4, gradeTo: 4, note: '留年' } });
		const body = replyText(await promotionAnswer.run(ctx, { id: '2026:stay' }));
		expect(body).toContain('2026年度: 学部4年');
		expect(body).toContain('留年で受け付けた');
	});

	it('古い DM の退部ボタンを押されても登録情報は触らず、断る', async () => {
		const { ctx, answerPromotion } = context();
		const body = replyText(await promotionAnswer.run(ctx, { id: '2026:leave' }));
		expect(answerPromotion).not.toHaveBeenCalled();
		expect(body).toContain('退部はこの DM からはできない');
		expect(body).toContain('管理者に伝えて');
	});

	it('卒業は OB/OG として残し、お祝いを添える', async () => {
		const { ctx } = context({ answer: { ok: true, gradeFrom: 6, gradeTo: 10, note: '卒業' } });
		const body = replyText(await promotionAnswer.run(ctx, { id: '2026:graduate' }));
		expect(body).toContain('OB・OG');
		expect(body).toContain('卒業おめでとう');
	});

	it('回答済み・期限切れ・対象外は理由を返す', async () => {
		const answered = context({ answer: { ok: false, reason: 'answered' } });
		expect(replyText(await promotionAnswer.run(answered.ctx, { id: '2026:confirm' }))).toContain('すでに回答している');

		const deadline = context({ answer: { ok: false, reason: 'deadline' } });
		expect(replyText(await promotionAnswer.run(deadline.ctx, { id: '2026:confirm' }))).toContain('回答期限を過ぎている');

		const notTarget = context({ answer: { ok: false, reason: 'not-target' } });
		expect(replyText(await promotionAnswer.run(notTarget.ctx, { id: '2026:confirm' }))).toContain('対象ではない');
	});

	it('ロール同期が失敗しても回答は成立させる', async () => {
		const { ctx } = context({ syncError: new Error('boom') });
		expect(replyText(await promotionAnswer.run(ctx, { id: '2026:confirm' }))).toContain('として受け付けた');
	});

	it('受け付けない選択（違う等）は input で弾く', () => {
		expect(() => promotionAnswer.input.parse({ id: '2026:correct' })).toThrow();
		expect(() => promotionAnswer.input.parse({ id: '2026:unknown' })).toThrow();
		expect(() => promotionAnswer.input.parse({ id: '2026' })).toThrow();
		expect(promotionAnswer.input.parse({ id: '2026:stay' })).toEqual({ id: '2026:stay' });
		expect(promotionAnswer.input.parse({ id: '2026:graduate' })).toEqual({ id: '2026:graduate' });
	});
});

describe('promotion.correct（違う）', () => {
	it('学年と理由のモーダルを開く', async () => {
		const { ctx } = context();
		const result = await promotionCorrect.run(ctx, { id: '2026' });
		if (result.kind !== 'modal') throw new Error('modal を期待した');
		expect(result.modal.custom_id).toBe('act:promotion.correct.submit:2026');
		const ids = result.modal.components.map((component) => (component as APILabelComponent).component.custom_id);
		expect(ids).toEqual(['grade', 'note']);
		expect(result.modal.components[0]?.type).toBe(ComponentType.Label);
	});

	it('留年の申告はその場で反映する', async () => {
		const { ctx, correctPromotion, syncMemberRoles } = context();
		const result = await promotionCorrectSubmit.run(ctx, { id: '2026', grade: '2' });
		expect(correctPromotion).toHaveBeenCalledWith(2026, ACTOR, 2);
		expect(syncMemberRoles).toHaveBeenCalledWith(ACTOR);
		expect(replyText(result)).toContain('2026年度: 学部2年');
		expect(replyText(result)).toContain('本人の申告');
	});

	it('計算どおりの進級もその場で反映する', async () => {
		const { ctx, correctPromotion } = context({ correct: { ok: true, gradeFrom: 2, gradeTo: 3, note: '本人の申告' } });
		const result = await promotionCorrectSubmit.run(ctx, { id: '2026', grade: '3' });
		expect(correctPromotion).toHaveBeenCalledWith(2026, ACTOR, 3);
		expect(replyText(result)).toContain('学部3年');
	});

	it('自由記述があれば管理者の承認待ちに積む', async () => {
		const { ctx, markPromotionOther, correctPromotion } = context();
		const result = await promotionCorrectSubmit.run(ctx, { id: '2026', grade: '3', note: '編入した' });
		expect(correctPromotion).not.toHaveBeenCalled();
		expect(markPromotionOther).toHaveBeenCalledWith(2026, ACTOR, '編入した');
		if (result.kind !== 'pending') throw new Error('pending を期待した');
		expect(result.actionId).toBe('member.promotion.apply');
		expect(result.input).toMatchObject({ user: ACTOR, fiscal_year: 2026, grade: 3, note: '編入した' });
		expect(result.fields?.find((field) => field.label === '申告')?.value).toBe('学部3年');
	});

	it('OB/OG を選ぶと卒業扱いでその場で反映する', async () => {
		const { ctx, correctPromotion, markPromotionOther } = context({
			correct: { ok: true, gradeFrom: 4, gradeTo: 10, note: '卒業' },
		});
		const result = await promotionCorrectSubmit.run(ctx, { id: '2026', grade: '10' });
		expect(correctPromotion).toHaveBeenCalledWith(2026, ACTOR, 10);
		expect(markPromotionOther).not.toHaveBeenCalled();
		const body = replyText(result);
		expect(body).toContain('OB・OG');
		expect(body).toContain('卒業おめでとう');
	});

	it('想定外の学年（飛び級）は承認待ちに積む', async () => {
		const { ctx, correctPromotion, markPromotionOther } = context();
		const result = await promotionCorrectSubmit.run(ctx, { id: '2026', grade: '5' });
		expect(correctPromotion).not.toHaveBeenCalled();
		expect(markPromotionOther).toHaveBeenCalledWith(2026, ACTOR, '');
		if (result.kind !== 'pending') throw new Error('pending を期待した');
		expect(result.input).toMatchObject({ grade: 5, user: ACTOR });
	});

	it('登録情報に学年が無ければ受け付けない', async () => {
		const { ctx } = context({ member: member(null) });
		expect(replyText(await promotionCorrectSubmit.run(ctx, { id: '2026', grade: '3' }))).toContain('学年が分からない');
	});

	it('期限切れ・回答済みは理由を返す', async () => {
		const deadline = context({ correct: { ok: false, reason: 'deadline' } });
		expect(replyText(await promotionCorrectSubmit.run(deadline.ctx, { id: '2026', grade: '2' }))).toContain('回答期限を過ぎている');

		const answered = context({ correct: { ok: false, reason: 'answered' } });
		expect(replyText(await promotionCorrectSubmit.run(answered.ctx, { id: '2026', grade: '2' }))).toContain('すでに回答している');
	});

	it('進級確認が終わっていれば積まない', async () => {
		const { ctx } = context({ other: false });
		expect(replyText(await promotionCorrectSubmit.run(ctx, { id: '2026', grade: '3', note: '編入' }))).toContain(
			'終了しているか、すでに回答済み',
		);
	});

	it('学年の選択肢は7件だけ', () => {
		expect(() => promotionCorrectSubmit.input.parse({ id: '2026', grade: '7' })).toThrow();
		expect(() => promotionCorrectSubmit.input.parse({ id: '2026', grade: '10' })).not.toThrow();
	});
});

describe('member.promotion.apply（承認）', () => {
	it('承認で学年を反映し、ロール同期を積む', async () => {
		const { ctx, applyPromotionGrade, syncMemberRoles } = context();
		const admin = { ...ctx, actor: { ...ctx.actor, isAdmin: true } };
		const result = await memberPromotionApply.run(admin, { user: ACTOR, fiscal_year: 2026, grade: 5 });
		expect(applyPromotionGrade).toHaveBeenCalledWith(ACTOR, 2026, 5, null);
		expect(syncMemberRoles).toHaveBeenCalledWith(ACTOR);
		expect(replyText(result)).toContain('修士1年');
	});

	it('OB/OG は登録を残す（退部にしない）', async () => {
		const { ctx } = context();
		const admin = { ...ctx, actor: { ...ctx.actor, isAdmin: true } };
		const result = await memberPromotionApply.run(admin, { user: ACTOR, fiscal_year: 2026, grade: 10 });
		expect(replyText(result)).toContain('OB・OG として登録を残す');
	});
});
