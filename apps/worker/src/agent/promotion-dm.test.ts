import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PromotionCampaign } from '../domain/types';
import { withTestDatabase } from '../testing/test-database';
import { deliverPromotionDms } from './promotion-dm';
import * as queries from './queries';
import type { SqlDatabase } from './sql';

const CAMPAIGN: PromotionCampaign = {
	fiscalYear: 2026,
	startedAt: 1,
	deadlineAt: Date.now() + 60_000,
	closedAt: null,
	origin: 'https://example.com',
};

function setup(db: SqlDatabase, discordIds: string[]) {
	queries.createPromotionCampaign(db, CAMPAIGN);
	queries.addPromotionTargets(
		db,
		CAMPAIGN.fiscalYear,
		discordIds.map((discordId) => ({ discordId, gradeFrom: 2 })),
	);
}

function fakeRest(options: { failOn?: string } = {}) {
	return {
		createDM: vi.fn(async (userId: string) => ({ id: `dm:${userId}` })),
		sendMessage: vi.fn(async (channelId: string, _body: unknown) => {
			if (options.failOn !== undefined && channelId === `dm:${options.failOn}`) {
				throw Object.assign(new Error('50007'), { status: 403 });
			}
			return { id: 'm' };
		}),
	};
}

afterEach(() => {
	vi.restoreAllMocks();
});

describe('deliverPromotionDms', () => {
	it('バッチごとに送り、残りがあれば続きを次に回す', () =>
		withTestDatabase(async (db) => {
			setup(db, ['u1', 'u2', 'u3']);
			const rest = fakeRest();

			await expect(deliverPromotionDms({ db, campaign: CAMPAIGN, rest, batchSize: 2 })).resolves.toEqual({
				sent: 2,
				failed: 0,
				remaining: 1,
				unreachable: null,
			});
			expect(rest.createDM).toHaveBeenCalledTimes(2);

			await expect(deliverPromotionDms({ db, campaign: CAMPAIGN, rest, batchSize: 2 })).resolves.toEqual({
				sent: 1,
				failed: 0,
				remaining: 0,
				unreachable: null,
			});
			expect(rest.createDM).toHaveBeenCalledTimes(3);

			expect(queries.listPromotionTargets(db, 2026).map((target) => target.dmState)).toEqual(['sent', 'sent', 'sent']);
		}));

	it('失敗した人をまとめて返し、報告は1回だけ', () =>
		withTestDatabase(async (db) => {
			setup(db, ['u1', 'u2']);
			const rest = fakeRest({ failOn: 'u2' });

			const first = await deliverPromotionDms({ db, campaign: CAMPAIGN, rest });
			expect(first.sent).toBe(1);
			expect(first.failed).toBe(1);
			expect(first.remaining).toBe(0);
			expect(first.unreachable?.map((target) => target.discordId)).toEqual(['u2']);

			const second = await deliverPromotionDms({ db, campaign: CAMPAIGN, rest });
			expect(second.unreachable).toBeNull();
			expect(queries.promotionUnreachableReportedAt(db, 2026)).not.toBeNull();
		}));

	it('送信済みの人には送り直さない', () =>
		withTestDatabase(async (db) => {
			setup(db, ['u1', 'u2']);
			queries.markPromotionDm(db, 2026, 'u1', 'sent');
			const rest = fakeRest();

			await deliverPromotionDms({ db, campaign: CAMPAIGN, rest });

			expect(rest.createDM).toHaveBeenCalledTimes(1);
			expect(rest.createDM).toHaveBeenCalledWith('u2');
		}));

	it('DM の期限を文面に入れる', () =>
		withTestDatabase(async (db) => {
			setup(db, ['u1']);
			const rest = fakeRest();

			await deliverPromotionDms({ db, campaign: CAMPAIGN, rest });

			const body = JSON.stringify(rest.sendMessage.mock.calls[0]?.[1]);
			expect(body).toContain('2026年度');
		}));
});
