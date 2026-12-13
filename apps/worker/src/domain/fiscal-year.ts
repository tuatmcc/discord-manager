const JST_OFFSET_MS = 9 * 60 * 60 * 1000;

export const DEFAULT_FISCAL_START_MONTH = 4;

function jstMonthOf(now: Date): number {
	return new Date(now.getTime() + JST_OFFSET_MS).getUTCMonth() + 1;
}

export function fiscalYearOf(now: Date, startMonth: number = DEFAULT_FISCAL_START_MONTH): number {
	const jst = new Date(now.getTime() + JST_OFFSET_MS);
	const year = jst.getUTCFullYear();
	const month = jst.getUTCMonth() + 1;
	return month >= startMonth ? year : year - 1;
}

export function promotionFiscalYearOf(now: Date, startMonth: number = DEFAULT_FISCAL_START_MONTH): number {
	const fiscalYear = fiscalYearOf(now, startMonth);
	return jstMonthOf(now) >= startMonth ? fiscalYear : fiscalYear + 1;
}
