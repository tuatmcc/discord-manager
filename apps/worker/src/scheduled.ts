import { runActionWithAudit } from './actions/execute';
import type { DiscordRest } from './discord/rest';
import { promotionFiscalYearOf } from './domain/fiscal-year';
import type { StoreApi } from './store/contract';

const JST_OFFSET_MS = 9 * 60 * 60 * 1000;

/**
 * 年度開始月の1日（JST）に、一括進級の承認待ちを自動で作る。
 * 実際の進級は承認時（`year.rollover.start`）に行うため、ここでは承認待ちの作成だけを行う。
 * `year.rollover` のガード（実行中・実行済み・同じ年度の承認待ちあり・対象者なし）はそのまま効く。
 * 戻り値は承認待ちを作成したかどうか。
 */
export async function runAutoRolloverIfDue(args: { store: StoreApi; rest: DiscordRest; scheduledTime: number }): Promise<boolean> {
	const settings = await args.store.getSettings();
	if (!settings.autoRollover) return false;

	const jst = new Date(args.scheduledTime + JST_OFFSET_MS);
	if (jst.getUTCDate() !== 1 || jst.getUTCMonth() + 1 !== settings.fiscalStartMonth) return false;

	const fiscalYear = promotionFiscalYearOf(new Date(args.scheduledTime), settings.fiscalStartMonth);
	const { pending } = await runActionWithAudit(
		{
			actor: { id: 'system', name: 'system', isAdmin: true },
			store: args.store,
			rest: args.rest,
		},
		'year.rollover',
		{ fiscal_year: fiscalYear },
	);
	if (pending !== null) console.log('auto rollover pending created', { fiscalYear, pendingId: pending.id });
	return pending !== null;
}
