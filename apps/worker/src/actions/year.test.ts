import { afterEach, describe, expect, it, vi } from 'vitest';
import type { GuildAgentApi } from '../agent/api';
import type { MemberView, PromotionCampaign, PromotionTarget } from '../agent/types';
import * as ledgerFunctions from '../agent/ledger';
import { migrate } from '../agent/sql';
import { testDatabase } from '../agent/test-db';
import { formatJst } from '../agent/promotion';
import type { DiscordRest } from '../discord/rest';
import { plainText } from '../discord/components';
import type { ActionContext, ActionResult } from './types';
import { yearRollover, yearRolloverStart } from './year';

const ACTOR = '111111111111111111';
const TARGET = '222222222222222222';

afterEach(() => {
	vi.useRealTimers();
});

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
	if (result.kind === 'modal' || result.kind === 'pending') throw new Error('reply か error を期待した');
	return plainText(result.components);
}

function context(
	options: {
		members?: MemberView[];
		open?: PromotionCampaign | null;
		existing?: PromotionCampaign | null;
		created?: boolean;
		campaign?: PromotionCampaign;
		targets?: PromotionTarget[];
		dmFails?: boolean;
		markSentFails?: string[];
	} = {},
) {
	const getSettings = vi.fn(async () => ({ fiscalStartMonth: 4, gradeRoleIds: {} }));
	const getOpenPromotionCampaign = vi.fn(async () => options.open ?? null);
	const getPromotionCampaign = vi.fn(async () => options.existing ?? null);
	const listMembers = vi.fn(async () => options.members ?? []);
	const startPromotionCampaign = vi.fn(async (fiscalYear: number, deadlineAt: number) => ({
		created: options.created ?? true,
		campaign: options.campaign ?? { ...CAMPAIGN, fiscalYear, deadlineAt },
		targets: options.targets ?? [TARGET_ROW],
	}));
	const markPromotionDm = vi.fn(async (_fiscalYear: number, discordId: string, state: 'sent' | 'failed') => {
		if (state === 'sent' && options.markSentFails?.includes(discordId)) throw new Error('ledger write failed');
	});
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
	const sendMessage = vi.fn(async (_channelId: string, _message: unknown) => {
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
		expect(result.input).toEqual({ fiscal_year: 2026, deadline_at: expect.any(Number) });
		expect(result.fields?.find((field) => field.label === '対象者')?.value).toContain('1 名');
		expect(result.fields?.find((field) => field.label === '回答期限')?.value).toContain(
			formatJst((result.input as { deadline_at: number }).deadline_at),
		);
	});

	it('4月前は進級後の学年が属する年度を既定にする', async () => {
		vi.useFakeTimers();
		vi.setSystemTime(new Date('2026-02-15T00:00:00Z'));
		const { ctx } = context({ members: [member(TARGET, 2)] });
		const result = await yearRollover.run(ctx, {});
		if (result.kind !== 'pending') throw new Error('pending を期待した');
		expect(result.input).toMatchObject({ fiscal_year: 2026 });
	});

	it('対象者が居なければ invalid で積まない', async () => {
		const { ctx } = context({ members: [member(TARGET, 10)] });
		const result = await yearRollover.run(ctx, { fiscal_year: 2026 });
		expect(result.kind).toBe('error');
		if (result.kind !== 'error') return;
		expect(result.code).toBe('invalid');
		expect(replyText(result)).toContain('対象者が居ない');
	});

	it('実行中・実行済みなら conflict で始めない', async () => {
		const running = await yearRollover.run(context({ open: CAMPAIGN }).ctx, {});
		expect(running.kind).toBe('error');
		if (running.kind !== 'error') return;
		expect(running.code).toBe('conflict');
		expect(replyText(running)).toContain('実行中');

		const done = await yearRollover.run(context({ existing: { ...CAMPAIGN, closedAt: 1 } }).ctx, { fiscal_year: 2026 });
		expect(done.kind).toBe('error');
		if (done.kind !== 'error') return;
		expect(done.code).toBe('conflict');
		expect(replyText(done)).toContain('実行済み');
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

	it('承認待ちに積んだ期限で開始する（承認が遅れても期限は伸びない）', async () => {
		const { ctx, startPromotionCampaign, sendMessage } = context();
		const deadlineAt = Date.now() + 1234;
		await yearRolloverStart.run(ctx, { fiscal_year: 2026, deadline_at: deadlineAt });
		expect(startPromotionCampaign).toHaveBeenCalledWith(2026, deadlineAt);
		expect(JSON.stringify(sendMessage.mock.calls[0]?.[1])).toContain(formatJst(deadlineAt));
	});

	it('実行済みなら conflict で何もしない', async () => {
		const { ctx, startPromotionCampaign, sendMessage } = context({ created: false });
		const result = await yearRolloverStart.run(ctx, { fiscal_year: 2026 });
		expect(markDmNever(startPromotionCampaign)).toBe(1);
		expect(sendMessage).not.toHaveBeenCalled();
		expect(result.kind).toBe('error');
		if (result.kind !== 'error') return;
		expect(result.code).toBe('conflict');
		expect(replyText(result)).toContain('実行済み');
	});

	it('別年度の進級確認が実行中なら conflict で開始せず、その年度を返す', async () => {
		const { ctx, sendMessage } = context({ created: false, campaign: CAMPAIGN });
		const result = await yearRolloverStart.run(ctx, { fiscal_year: 2027 });
		expect(sendMessage).not.toHaveBeenCalled();
		expect(result.kind).toBe('error');
		if (result.kind !== 'error') return;
		expect(result.code).toBe('conflict');
		const body = replyText(result);
		expect(body).toContain('2026年度の進級確認が実行中');
		expect(body).toContain(formatJst(CAMPAIGN.deadlineAt));
	});

	it('DM の記録に失敗しても他の対象者へ送り続ける', async () => {
		const OTHER = '444444444444444444';
		const { ctx, markPromotionDm, sendMessage } = context({
			targets: [TARGET_ROW, { ...TARGET_ROW, discordId: OTHER }],
			markSentFails: [TARGET],
		});
		const result = await yearRolloverStart.run(ctx, { fiscal_year: 2026 });

		expect(sendMessage).toHaveBeenCalledTimes(2);
		expect(markPromotionDm).toHaveBeenCalledWith(2026, TARGET, 'failed', 'ledger write failed');
		expect(markPromotionDm).toHaveBeenCalledWith(2026, OTHER, 'sent');
		expect(result.kind).toBe('pending');
		if (result.kind !== 'pending') throw new Error('pending を期待した');
		expect(result.fields?.find((field) => field.label === 'DM 送信')?.value).toBe('1 / 2 名');
	});
});

describe('year.rollover（実際の台帳）', () => {
	it('2件の承認待ちを積んで両方承認しても、open なキャンペーンは1つだけ', async () => {
		const db = testDatabase();
		migrate(db);
		ledgerFunctions.upsertMember(db, { discordId: TARGET, displayName: 'OKAZU', status: 'active', grade: 2 });

		const ledger = {
			getSettings: async () => ledgerFunctions.readSettings(db),
			getOpenPromotionCampaign: async () => ledgerFunctions.getOpenPromotionCampaign(db),
			getPromotionCampaign: async (fiscalYear: number) => ledgerFunctions.getPromotionCampaign(db, fiscalYear),
			listMembers: async (filter?: { status?: string }) => ledgerFunctions.listMembers(db, filter),
			startPromotionCampaign: async (fiscalYear: number, deadlineAt: number) =>
				ledgerFunctions.startPromotionCampaign(db, { fiscalYear, startedAt: Date.now(), deadlineAt }),
			markPromotionDm: async (fiscalYear: number, discordId: string, state: 'sent' | 'failed', error: string | null = null) =>
				ledgerFunctions.markPromotionDm(db, fiscalYear, discordId, state, error),
			recordAudit: async () => {},
		} as unknown as GuildAgentApi;
		const createDM = vi.fn(async () => ({ id: 'dm' }));
		const sendMessage = vi.fn(async () => ({ id: 'm' }));
		const ctx: ActionContext = {
			env: {} as Env,
			guildId: 'g',
			actor: { id: ACTOR, name: 'admin', isAdmin: true },
			ledger,
			rest: { createDM, sendMessage } as unknown as DiscordRest,
			approval: null,
		};

		const first = await yearRollover.run(ctx, { fiscal_year: 2026 });
		const second = await yearRollover.run(ctx, { fiscal_year: 2027 });
		if (first.kind !== 'pending' || second.kind !== 'pending') throw new Error('pending を期待した');

		await yearRolloverStart.run(ctx, first.input as { fiscal_year: number; deadline_at: number });
		const result = await yearRolloverStart.run(ctx, second.input as { fiscal_year: number; deadline_at: number });

		expect(sendMessage).toHaveBeenCalledTimes(1);
		expect(replyText(result)).toContain('2026年度の進級確認が実行中');
		expect(ledgerFunctions.getPromotionCampaign(db, 2027)).toBeNull();
		db.close();
	});
});

function markDmNever(fn: ReturnType<typeof vi.fn>): number {
	return fn.mock.calls.length;
}
