import { afterEach, describe, expect, it, vi } from 'vitest';
import type { StoreApi } from '../store/contract';
import type { Member, MemberStatus, PromotionCampaign, PromotionTarget } from '../domain/types';
import * as queries from '../agent/queries';
import { withTestDatabase } from '../testing/test-database';
import { ACTION_IDS } from '../domain/action-ids';
import { formatJst } from '../domain/promotion';
import { promotionUnreachableInputSignature } from '../store/promotion-unreachable';
import type { DiscordRest } from '../discord/rest';
import { plainText } from '../discord/components';
import type { ActionContext, ActionResult } from './types';
import { actionInputSignatureOf } from './registry';
import { yearRollover, yearRolloverStart } from './year';

const ACTOR = '111111111111111111';
const TARGET = '222222222222222222';
const ORIGIN = 'https://example.com';

afterEach(() => {
	vi.useRealTimers();
});

const CAMPAIGN: PromotionCampaign = {
	fiscalYear: 2026,
	startedAt: 1,
	deadlineAt: Date.now() + 1000,
	closedAt: null,
	origin: ORIGIN,
};
const TARGET_ROW: PromotionTarget = {
	fiscalYear: 2026,
	discordId: TARGET,
	gradeFrom: 2,
	dmState: 'pending',
	dmError: null,
	answeredAt: 1,
	choice: 'auto',
	note: null,
	gradeTo: 3,
};

function member(discordId: string, grade: number | null): Member {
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
		members?: Member[];
		open?: PromotionCampaign | null;
		existing?: PromotionCampaign | null;
		created?: boolean;
		campaign?: PromotionCampaign;
		targets?: PromotionTarget[];
		origin?: string | undefined;
		pendings?: {
			actionId: string;
			input: Record<string, unknown>;
			inputSignature: string;
			fields: { label: string; value: string }[];
			expiresAt: number;
		}[];
	} = {},
) {
	const getSettings = vi.fn(async () => ({ fiscalStartMonth: 4, gradeRoleIds: {}, approvalChannelId: null, autoRollover: false }));
	const closeExpiredPromotionCampaign = vi.fn(async () => null);
	const getOpenPromotionCampaign = vi.fn(async () => options.open ?? null);
	const getPromotionCampaign = vi.fn(async () => options.existing ?? null);
	const listMembers = vi.fn(async () => options.members ?? []);
	const startPromotionCampaign = vi.fn(async (fiscalYear: number, deadlineAt: number, origin: string) => ({
		created: options.created ?? true,
		campaign: options.campaign ?? { ...CAMPAIGN, fiscalYear, deadlineAt, origin },
		targets: options.targets ?? [TARGET_ROW],
	}));
	const enqueueRoleResync = vi.fn(async () => ({ enqueued: 1 }));
	const recordAudit = vi.fn(async () => {});
	const listPendingDetails = vi.fn(async () => options.pendings ?? []);
	const store = {
		getSettings,
		closeExpiredPromotionCampaign,
		getOpenPromotionCampaign,
		getPromotionCampaign,
		listMembers,
		startPromotionCampaign,
		enqueueRoleResync,
		recordAudit,
		listPendingDetails,
	} as unknown as StoreApi;
	const ctx: ActionContext = {
		origin: 'origin' in options ? options.origin : ORIGIN,
		actor: { id: ACTOR, name: 'admin', isAdmin: true },
		store,
		rest: {} as DiscordRest,
		approval: null,
	};
	return { ctx, startPromotionCampaign, enqueueRoleResync, recordAudit, closeExpiredPromotionCampaign };
}

describe('year.rollover（プレビュー）', () => {
	it('期限切れのキャンペーンを閉じてから承認待ちを作る', async () => {
		const { ctx, closeExpiredPromotionCampaign } = context({ members: [member(TARGET, 2)] });
		const result = await yearRollover.run(ctx, { fiscal_year: 2026 });
		expect(closeExpiredPromotionCampaign).toHaveBeenCalledTimes(1);
		expect(result.kind).toBe('pending');
	});
	it('対象者と進める学年を見せて承認待ちに追加する', async () => {
		const { ctx } = context({ members: [member(TARGET, 2), member(ACTOR, 10), member('333', null)] });
		const result = await yearRollover.run(ctx, { fiscal_year: 2026 });
		expect(result.kind).toBe('pending');
		if (result.kind !== 'pending') throw new Error('pending を期待した');
		expect(result.actionId).toBe('year.rollover.start');
		expect(result.input).toEqual({ fiscal_year: 2026 });
		expect(result.fields.find((field) => field.label === '申請の種類')?.value).toBe('一括進級');
		expect(result.fields?.find((field) => field.label === '対象者')?.value).toContain('1 名');
		expect(result.fields?.find((field) => field.label === '進める学年')?.value).toContain('学部2年 → 学部3年: 1 名');
		expect(result.fields?.find((field) => field.label === '更新の受付期間')?.value).toContain('2週間');
	});

	it('修士2年は OB・OG に進める', async () => {
		const { ctx } = context({ members: [member(TARGET, 6)] });
		const result = await yearRollover.run(ctx, { fiscal_year: 2026 });
		if (result.kind !== 'pending') throw new Error('pending を期待した');
		expect(result.fields?.find((field) => field.label === '進める学年')?.value).toContain('修士2年 → OB・OG: 1 名');
	});

	it('4月前は進級後の学年が属する年度を既定にする', async () => {
		vi.useFakeTimers();
		vi.setSystemTime(new Date('2026-02-15T00:00:00Z'));
		const { ctx } = context({ members: [member(TARGET, 2)] });
		const result = await yearRollover.run(ctx, {});
		if (result.kind !== 'pending') throw new Error('pending を期待した');
		expect(result.input).toMatchObject({ fiscal_year: 2026 });
	});

	it('同じ年度の承認待ちが開いていれば conflict で二重に作らない', async () => {
		const { ctx } = context({
			members: [member(TARGET, 2)],
			pendings: [
				{
					actionId: 'year.rollover.start',
					input: { fiscal_year: 2026 },
					inputSignature: actionInputSignatureOf('year.rollover.start'),
					fields: [{ label: '申請の種類', value: '一括進級' }],
					expiresAt: Date.now() + 1000,
				},
			],
		});
		const result = await yearRollover.run(ctx, { fiscal_year: 2026 });
		expect(result.kind).toBe('error');
		if (result.kind !== 'error') return;
		expect(result.code).toBe('conflict');
		expect(replyText(result)).toContain('承認待ちです');
	});

	it('別年度の承認待ちなら作れる', async () => {
		const { ctx } = context({
			members: [member(TARGET, 2)],
			pendings: [
				{
					actionId: 'year.rollover.start',
					input: { fiscal_year: 2025 },
					inputSignature: actionInputSignatureOf('year.rollover.start'),
					fields: [{ label: '申請の種類', value: '一括進級' }],
					expiresAt: Date.now() + 1000,
				},
			],
		});
		const result = await yearRollover.run(ctx, { fiscal_year: 2026 });
		expect(result.kind).toBe('pending');
	});

	it('対象者がいなければ invalid で追加しない', async () => {
		const { ctx } = context({ members: [member(TARGET, 10)] });
		const result = await yearRollover.run(ctx, { fiscal_year: 2026 });
		expect(result.kind).toBe('error');
		if (result.kind !== 'error') return;
		expect(result.code).toBe('invalid');
		expect(replyText(result)).toContain('対象者がいません');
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

describe('member.promotion.unreachable', () => {
	it('DM 送信失敗の承認待ちに付ける署名は action の署名と一致する', () => {
		expect(promotionUnreachableInputSignature).toBe(actionInputSignatureOf(ACTION_IDS.memberPromotionUnreachable));
	});
});

describe('year.rollover.start', () => {
	it('学年を進め、DM の送信は Durable Object に任せる', async () => {
		const { ctx, startPromotionCampaign, enqueueRoleResync } = context();
		const result = await yearRolloverStart.run(ctx, { fiscal_year: 2026 });
		expect(startPromotionCampaign).toHaveBeenCalledWith(2026, expect.any(Number), ORIGIN);
		expect(enqueueRoleResync).toHaveBeenCalledTimes(1);
		const body = replyText(result);
		expect(body).toContain('一括進級を適用しました');
		expect(body).toContain('1 名を1つ進めました');
		expect(body).toContain('DM: 1 名に順次送信します');
	});

	it('origin が無ければ何も進めない', async () => {
		const { ctx, startPromotionCampaign } = context({ origin: undefined });
		const result = await yearRolloverStart.run(ctx, { fiscal_year: 2026 });
		expect(startPromotionCampaign).not.toHaveBeenCalled();
		expect(result.kind).toBe('error');
		if (result.kind !== 'error') return;
		expect(replyText(result)).toContain('origin が分かりません');
	});

	it('実行済みなら conflict で何もしない', async () => {
		const { ctx, startPromotionCampaign } = context({ created: false });
		const result = await yearRolloverStart.run(ctx, { fiscal_year: 2026 });
		expect(startPromotionCampaign).toHaveBeenCalledTimes(1);
		expect(result.kind).toBe('error');
		if (result.kind !== 'error') return;
		expect(result.code).toBe('conflict');
		expect(replyText(result)).toContain('実行済み');
	});

	it('別年度の一括進級が実行中なら conflict で開始せず、その年度を返す', async () => {
		const { ctx } = context({ created: false, campaign: CAMPAIGN });
		const result = await yearRolloverStart.run(ctx, { fiscal_year: 2027 });
		expect(result.kind).toBe('error');
		if (result.kind !== 'error') return;
		expect(result.code).toBe('conflict');
		const body = replyText(result);
		expect(body).toContain('2026年度の一括進級が実行中');
		expect(body).toContain(formatJst(CAMPAIGN.deadlineAt));
	});
});

describe('year.rollover（実際の登録情報）', () => {
	it('学年を進め、履歴と対象者を残し、open なキャンペーンは1つだけ', () =>
		withTestDatabase(async (db) => {
			queries.upsertMember(db, { discordId: TARGET, displayName: 'OKAZU', status: 'active', grade: 2 });

			const store = {
				getSettings: async () => queries.readSettings(db),
				closeExpiredPromotionCampaign: async (now?: number) => {
					const open = queries.getOpenPromotionCampaign(db);
					const at = now ?? Date.now();
					if (!open || open.deadlineAt > at) return null;
					return { fiscalYear: open.fiscalYear, unanswered: queries.closePromotionCampaign(db, open.fiscalYear, at) };
				},
				getOpenPromotionCampaign: async () => queries.getOpenPromotionCampaign(db),
				getPromotionCampaign: async (fiscalYear: number) => queries.getPromotionCampaign(db, fiscalYear),
				listMembers: async (filter?: { status?: MemberStatus; grade?: number }) => queries.listMembers(db, filter),
				startPromotionCampaign: async (fiscalYear: number, deadlineAt: number, origin: string) =>
					queries.startPromotionCampaign(db, { fiscalYear, startedAt: Date.now(), deadlineAt, origin }),
				enqueueRoleResync: async () => ({ enqueued: 1 }),
				recordAudit: async () => {},
				listPendingDetails: async () => [],
			} as unknown as StoreApi;
			const ctx: ActionContext = {
				origin: ORIGIN,
				actor: { id: ACTOR, name: 'admin', isAdmin: true },
				store,
				rest: {} as DiscordRest,
				approval: null,
			};

			const first = await yearRollover.run(ctx, { fiscal_year: 2026 });
			const second = await yearRollover.run(ctx, { fiscal_year: 2027 });
			if (first.kind !== 'pending' || second.kind !== 'pending') throw new Error('pending を期待した');

			await yearRolloverStart.run(ctx, first.input as { fiscal_year: number });
			const result = await yearRolloverStart.run(ctx, second.input as { fiscal_year: number });

			expect(replyText(result)).toContain('2026年度の一括進級が実行中');
			expect(queries.getPromotionCampaign(db, 2027)).toBeNull();
			expect(queries.getMember(db, TARGET)?.grade).toBe(3);
			expect(queries.getMemberHistory(db, TARGET).find((record) => record.fiscalYear === 2026)?.grade).toBe(3);
			expect(queries.listPromotionTargets(db, 2026).find((target) => target.discordId === TARGET)).toMatchObject({
				gradeFrom: 2,
				gradeTo: 3,
				choice: 'auto',
			});
		}));
});
