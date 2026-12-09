import { describe, expect, it, vi } from 'vitest';
import { ComponentType } from 'discord-api-types/v10';
import type { APILabelComponent } from 'discord-api-types/v10';
import type { GuildAgentApi } from '../agent/api';
import type { MemberView } from '../agent/types';
import type { DiscordRest } from '../discord/rest';
import { plainText } from '../discord/components';
import type { ActionContext, ActionResult } from './types';
import { memberPromotionApply, promotionAnswer, promotionOther, promotionOtherSubmit } from './promotion';

const ACTOR = '111111111111111111';

function replyText(result: ActionResult): string {
	if (result.kind !== 'reply') throw new Error('reply を期待した');
	return plainText(result.components);
}

function member(grade: number | null): MemberView {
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
		answer?: Awaited<ReturnType<GuildAgentApi['answerPromotion']>>;
		other?: boolean;
		member?: MemberView | null;
		syncError?: Error;
	} = {},
) {
	const answerPromotion = vi.fn(async () => options.answer ?? { ok: true as const, gradeFrom: 2, gradeTo: 3 });
	const markPromotionOther = vi.fn(async () => options.other ?? true);
	const getMember = vi.fn(async () => options.member ?? member(2));
	const setMemberStatus = vi.fn(async () => null);
	const applyPromotionGrade = vi.fn(async () => options.member ?? member(5));
	const syncMemberRoles = vi.fn(async () => {
		if (options.syncError) throw options.syncError;
		return { queued: 1 };
	});
	const setMemberGrade = vi.fn(async () => options.member ?? member(3));
	const recordAudit = vi.fn(async () => {});
	const ledger = {
		answerPromotion,
		markPromotionOther,
		getMember,
		setMemberStatus,
		applyPromotionGrade,
		syncMemberRoles,
		setMemberGrade,
		recordAudit,
	} as unknown as GuildAgentApi;
	const ctx: ActionContext = {
		env: {} as Env,
		guildId: 'g',
		actor: { id: ACTOR, name: 'okazu', isAdmin: false },
		ledger,
		rest: {} as DiscordRest,
		approval: null,
	};
	return { ctx, answerPromotion, markPromotionOther, getMember, setMemberStatus, applyPromotionGrade, syncMemberRoles };
}

describe('promotion.answer', () => {
	it('進級を受け付けてロール同期を積む', async () => {
		const { ctx, answerPromotion, syncMemberRoles } = context();
		const result = await promotionAnswer.run(ctx, { id: '2026:advance' });
		expect(answerPromotion).toHaveBeenCalledWith(2026, ACTOR, 'advance');
		expect(syncMemberRoles).toHaveBeenCalledWith(ACTOR);
		expect(replyText(result)).toContain('2026年度: 学部3年');
		expect(replyText(result)).toContain('として受け付けた');
	});

	it('回答済み・期限切れ・対象外は理由を返す', async () => {
		const answered = context({ answer: { ok: false, reason: 'answered' } });
		expect(replyText(await promotionAnswer.run(answered.ctx, { id: '2026:stay' }))).toContain('もう回答を受け付けている');

		const deadline = context({ answer: { ok: false, reason: 'deadline' } });
		expect(replyText(await promotionAnswer.run(deadline.ctx, { id: '2026:stay' }))).toContain('回答期限を過ぎている');

		const notTarget = context({ answer: { ok: false, reason: 'not-target' } });
		expect(replyText(await promotionAnswer.run(notTarget.ctx, { id: '2026:stay' }))).toContain('対象ではない');
	});

	it('卒業はお祝いを添える', async () => {
		const { ctx } = context({ answer: { ok: true, gradeFrom: 6, gradeTo: 10 } });
		expect(replyText(await promotionAnswer.run(ctx, { id: '2026:graduate' }))).toContain('卒業おめでとう');
	});

	it('ロール同期が失敗しても回答は成立させる', async () => {
		const { ctx } = context({ syncError: new Error('boom') });
		expect(replyText(await promotionAnswer.run(ctx, { id: '2026:advance' }))).toContain('として受け付けた');
	});
});

describe('promotion.other', () => {
	it('学年と補足のモーダルを開く', async () => {
		const { ctx } = context();
		const result = await promotionOther.run(ctx, { id: '2026' });
		if (result.kind !== 'modal') throw new Error('modal を期待した');
		expect(result.modal.custom_id).toBe('act:promotion.other.submit:2026');
		const ids = result.modal.components.map((component) => (component as APILabelComponent).component.custom_id);
		expect(ids).toEqual(['grade', 'note']);
		expect(result.modal.components[0]?.type).toBe(ComponentType.Label);
	});

	it('送信すると管理者の承認待ちに積む', async () => {
		const { ctx, markPromotionOther } = context();
		const result = await promotionOtherSubmit.run(ctx, { id: '2026', grade: '5', note: '修士に進学した' });
		expect(markPromotionOther).toHaveBeenCalledWith(2026, ACTOR, '修士に進学した');
		expect(result.kind).toBe('pending');
		if (result.kind !== 'pending') throw new Error('pending を期待した');
		expect(result.actionId).toBe('member.promotion.apply');
		expect(result.input).toMatchObject({ user: ACTOR, fiscal_year: 2026, grade: 5, note: '修士に進学した' });
		expect(result.fields?.find((field) => field.label === '希望')?.value).toBe('修士1年');
	});

	it('回答済み・期限切れなら積まない', async () => {
		const { ctx } = context({ other: false });
		const result = await promotionOtherSubmit.run(ctx, { id: '2026', grade: '5' });
		expect(replyText(result)).toContain('終了しているか、すでに回答済み');
	});
});

describe('member.promotion.apply', () => {
	it('管理者の承認で学年を反映し、ロール同期を積む', async () => {
		const { ctx, applyPromotionGrade, syncMemberRoles } = context();
		const admin = { ...ctx, actor: { ...ctx.actor, isAdmin: true } };
		const result = await memberPromotionApply.run(admin, { user: ACTOR, fiscal_year: 2026, grade: 5 });
		expect(applyPromotionGrade).toHaveBeenCalledWith(ACTOR, 2026, 5, null);
		expect(syncMemberRoles).toHaveBeenCalledWith(ACTOR);
		expect(replyText(result)).toContain('修士1年');
	});

	it('OB/OG は退部扱いにする', async () => {
		const { ctx } = context();
		const admin = { ...ctx, actor: { ...ctx.actor, isAdmin: true } };
		const result = await memberPromotionApply.run(admin, { user: ACTOR, fiscal_year: 2026, grade: 10 });
		expect(replyText(result)).toContain('退部扱い');
	});
});
