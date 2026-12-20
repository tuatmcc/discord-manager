import { describe, expect, it, vi } from 'vitest';
import type { Member, PromotionCampaign } from './domain/types';
import type { DiscordRest } from './discord/rest';
import type { StoreApi } from './store/contract';
import { actionInputSignatureOf } from './actions/registry';
import { runAutoRolloverIfDue } from './scheduled';

const TARGET = '222222222222222222';

function member(): Member {
	return {
		discordId: TARGET,
		displayName: 'OKAZU',
		status: 'active',
		grade: 2,
		joinedAt: 1,
		approvedAt: 1,
		leftAt: null,
		consentAt: null,
		source: 'command',
		updatedAt: 1,
	};
}

const CAMPAIGN: PromotionCampaign = {
	fiscalYear: 2026,
	startedAt: 1,
	deadlineAt: Date.now() + 1000,
	closedAt: 1,
	origin: 'https://example.com',
};

function harness(
	options: {
		autoRollover?: boolean;
		fiscalStartMonth?: number;
		existing?: PromotionCampaign | null;
		pendings?: {
			actionId: string;
			input: Record<string, unknown>;
			inputSignature: string;
			fields: { label: string; value: string; emphasis?: boolean }[];
			expiresAt: number;
		}[];
	} = {},
) {
	const createPending = vi.fn(async (input: Record<string, unknown>) => ({
		id: 'pa_test',
		actionId: input.actionId,
		input: input.input,
		inputSignature: input.inputSignature,
		fields: input.fields,
		summary: input.summary,
		requestedBy: input.requestedBy,
		requestedAt: Date.now(),
		expiresAt: Date.now() + 1000,
		state: 'open',
		resolvedBy: null,
		resolvedAt: null,
	}));
	const store = {
		getSettings: async () => ({
			fiscalStartMonth: options.fiscalStartMonth ?? 4,
			gradeRoleIds: {},
			approvalChannelId: null,
			autoRollover: options.autoRollover ?? true,
		}),
		closeExpiredPromotionCampaign: async () => null,
		getOpenPromotionCampaign: async () => null,
		getPromotionCampaign: async () => options.existing ?? null,
		listMembers: async () => [member()],
		listPendingDetails: async () => options.pendings ?? [],
		createPending,
		recordAudit: async () => {},
	} as unknown as StoreApi;
	const run = (iso: string) => runAutoRolloverIfDue({ store, rest: {} as DiscordRest, scheduledTime: Date.parse(iso) });
	return { createPending, run };
}

describe('runAutoRolloverIfDue', () => {
	it('年度開始月の1日（JST）に承認待ちを system で作る', async () => {
		vi.spyOn(console, 'log').mockImplementation(() => {});
		const { createPending, run } = harness();

		await expect(run('2026-04-01T03:00:00+09:00')).resolves.toBe(true);
		expect(createPending).toHaveBeenCalledTimes(1);
		const input = createPending.mock.calls[0]?.[0] as unknown as Record<string, unknown>;
		expect(input.actionId).toBe('year.rollover.start');
		expect(input.requestedBy).toBe('system');
		expect(input.input).toEqual({ fiscal_year: 2026 });
	});

	it('フラグが OFF なら年度開始月でも作らない', async () => {
		const { createPending, run } = harness({ autoRollover: false });

		await expect(run('2026-04-01T03:00:00+09:00')).resolves.toBe(false);
		expect(createPending).not.toHaveBeenCalled();
	});

	it('年度開始月の2日や別の月の1日には作らない', async () => {
		const { createPending, run } = harness();

		await expect(run('2026-04-02T03:00:00+09:00')).resolves.toBe(false);
		await expect(run('2026-05-01T03:00:00+09:00')).resolves.toBe(false);
		expect(createPending).not.toHaveBeenCalled();
	});

	it('年度開始月が1月なら1月1日に作る', async () => {
		vi.spyOn(console, 'log').mockImplementation(() => {});
		const { createPending, run } = harness({ fiscalStartMonth: 1 });

		await expect(run('2026-01-01T03:00:00+09:00')).resolves.toBe(true);
		const input = createPending.mock.calls[0]?.[0] as unknown as Record<string, unknown>;
		expect(input.input).toEqual({ fiscal_year: 2026 });
	});

	it('同じ年度のキャンペーンが済んでいれば作らない', async () => {
		const { createPending, run } = harness({ existing: CAMPAIGN });

		await expect(run('2026-04-01T03:00:00+09:00')).resolves.toBe(false);
		expect(createPending).not.toHaveBeenCalled();
	});

	it('同じ年度の承認待ちが開いていれば作らない', async () => {
		const { createPending, run } = harness({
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

		await expect(run('2026-04-01T03:00:00+09:00')).resolves.toBe(false);
		expect(createPending).not.toHaveBeenCalled();
	});
});
