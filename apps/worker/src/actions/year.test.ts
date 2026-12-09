import { describe, expect, it, vi } from 'vitest';
import type { GuildAgentApi } from '../agent/api';
import type { MemberView, PromotionCampaign, PromotionTarget } from '../agent/types';
import type { DiscordRest } from '../discord/rest';
import { plainText } from '../discord/components';
import type { ActionContext, ActionResult } from './types';
import { yearRollover, yearRolloverStart } from './year';

const ACTOR = '111111111111111111';
const TARGET = '222222222222222222';

const CAMPAIGN: PromotionCampaign = { fiscalYear: 2026, startedAt: 1, deadlineAt: Date.now() + 1000, closedAt: null };
const TARGET_ROW: PromotionTarget = {
	fiscalYear: 2026,
	discordId: TARGET,
	gradeFrom: 2,
	dmState: 'pending',
	dmError: null,
	reminders: 0,
	answeredAt: null,
	choice: null,
	note: null,
	gradeTo: null,
};

function member(discordId: string, grade: number | null): MemberView {
	return {
		discordId,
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

function replyText(result: ActionResult): string {
	if (result.kind !== 'reply') throw new Error('reply を期待した');
	return plainText(result.components);
}

function context(
	options: {
		members?: MemberView[];
		open?: PromotionCampaign | null;
		existing?: PromotionCampaign | null;
		created?: boolean;
		dmFails?: boolean;
	} = {},
) {
	const getSettings = vi.fn(async () => ({ fiscalStartMonth: 4, gradeRoleIds: {} }));
	const getOpenPromotionCampaign = vi.fn(async () => options.open ?? null);
	const getPromotionCampaign = vi.fn(async () => options.existing ?? null);
	const listMembers = vi.fn(async () => options.members ?? []);
	const startPromotionCampaign = vi.fn(async () => ({
		created: options.created ?? true,
		campaign: CAMPAIGN,
		targets: [TARGET_ROW],
	}));
	const markPromotionDm = vi.fn(async () => {});
	const recordAudit = vi.fn(async () => {});
	const ledger = {
		getSettings,
		getOpenPromotionCampaign,
		getPromotionCampaign,
		listMembers,
		startPromotionCampaign,
		markPromotionDm,
		recordAudit,
	} as unknown as GuildAgentApi;
	const createDM = vi.fn(async () => ({ id: 'dm' }));
	const sendMessage = vi.fn(async () => {
		if (options.dmFails) throw Object.assign(new Error('50007'), { status: 403 });
		return { id: 'm' };
	});
	const ctx: ActionContext = {
		env: {} as Env,
		guildId: 'g',
		actor: { id: ACTOR, name: 'admin', isAdmin: true },
		ledger,
		rest: { createDM, sendMessage } as unknown as DiscordRest,
		approval: null,
	};
	return { ctx, startPromotionCampaign, markPromotionDm, createDM, sendMessage };
}

describe('year.rollover（プレビュー）', () => {
	it('対象者と期限を見せて承認待ちに積む', async () => {
		const { ctx } = context({ members: [member(TARGET, 2), member(ACTOR, 10), member('333', null)] });
		const result = await yearRollover.run(ctx, { fiscal_year: 2026 });
		expect(result.kind).toBe('pending');
		if (result.kind !== 'pending') throw new Error('pending を期待した');
		expect(result.actionId).toBe('year.rollover.start');
		expect(result.input).toEqual({ fiscal_year: 2026 });
		expect(result.fields?.find((field) => field.label === '対象者')?.value).toContain('1 名');
		expect(result.fields?.some((field) => field.label === '回答期限')).toBe(true);
	});

	it('対象者が居なければ積まない', async () => {
		const { ctx } = context({ members: [member(TARGET, 10)] });
		expect(replyText(await yearRollover.run(ctx, { fiscal_year: 2026 }))).toContain('対象者が居ない');
	});

	it('実行中・実行済みなら始めない', async () => {
		const running = context({ open: CAMPAIGN });
		expect(replyText(await yearRollover.run(running.ctx, {}))).toContain('実行中');

		const done = context({ existing: { ...CAMPAIGN, closedAt: 1 } });
		expect(replyText(await yearRollover.run(done.ctx, { fiscal_year: 2026 }))).toContain('実行済み');
	});
});

describe('year.rollover.start', () => {
	it('対象者に DM を送り、送信済みにする', async () => {
		const { ctx, startPromotionCampaign, markPromotionDm, sendMessage } = context();
		const result = await yearRolloverStart.run(ctx, { fiscal_year: 2026 });
		expect(startPromotionCampaign).toHaveBeenCalledWith(2026, expect.any(Number));
		expect(sendMessage).toHaveBeenCalledWith('dm', expect.objectContaining({ components: expect.any(Array) }));
		expect(markPromotionDm).toHaveBeenCalledWith(2026, TARGET, 'sent');
		expect(replyText(result)).toContain('DM: 1 名に送った');
	});

	it('DM を送れない人は承認待ちに積む', async () => {
		const { ctx, markPromotionDm } = context({ dmFails: true });
		const result = await yearRolloverStart.run(ctx, { fiscal_year: 2026 });
		expect(markPromotionDm).toHaveBeenCalledWith(2026, TARGET, 'failed', expect.any(String));
		expect(result.kind).toBe('pending');
		if (result.kind !== 'pending') throw new Error('pending を期待した');
		expect(result.actionId).toBe('member.promotion.unreachable');
		expect(result.fields?.find((field) => field.label === '送れなかった人')?.value).toContain(TARGET);
	});

	it('実行済みなら何もしない', async () => {
		const { ctx, startPromotionCampaign, sendMessage } = context({ created: false });
		const result = await yearRolloverStart.run(ctx, { fiscal_year: 2026 });
		expect(markDmNever(startPromotionCampaign)).toBe(1);
		expect(sendMessage).not.toHaveBeenCalled();
		expect(replyText(result)).toContain('実行済み');
	});
});

function markDmNever(fn: ReturnType<typeof vi.fn>): number {
	return fn.mock.calls.length;
}
