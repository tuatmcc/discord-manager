import { describe, expect, it } from 'vitest';
import { fiscalYearOf, promotionFiscalYearOf } from './fiscal-year';

const jst = (iso: string) => new Date(iso);

describe('fiscalYearOf', () => {
	it('3/31 23:59 JST は前年度', () => {
		expect(fiscalYearOf(jst('2026-03-31T14:59:00Z'))).toBe(2025);
	});

	it('4/1 00:00 JST で年度が変わる', () => {
		expect(fiscalYearOf(jst('2026-03-31T15:00:00Z'))).toBe(2026);
	});

	it('開始月を変えられる', () => {
		expect(fiscalYearOf(jst('2026-01-10T00:00:00Z'), 1)).toBe(2026);
		expect(fiscalYearOf(jst('2025-12-31T00:00:00Z'), 1)).toBe(2025);
	});
});

describe('promotionFiscalYearOf', () => {
	it('3/31 は翌年度（進級後の学年が属する年度）', () => {
		expect(promotionFiscalYearOf(jst('2026-03-31T14:59:00Z'))).toBe(2026);
	});

	it('4/1 はその年度', () => {
		expect(promotionFiscalYearOf(jst('2026-03-31T15:00:00Z'))).toBe(2026);
		expect(promotionFiscalYearOf(jst('2026-06-01T00:00:00Z'))).toBe(2026);
	});

	it('2月は翌年度（今年度の履歴を進級後の学年で上書きしない）', () => {
		expect(promotionFiscalYearOf(jst('2026-02-15T00:00:00Z'))).toBe(2026);
		expect(promotionFiscalYearOf(jst('2025-12-31T15:00:00Z'))).toBe(2026);
	});

	it('開始月を変えても同じ規則になる', () => {
		expect(promotionFiscalYearOf(jst('2026-01-10T00:00:00Z'), 1)).toBe(2026);
		expect(promotionFiscalYearOf(jst('2026-01-10T00:00:00Z'), 4)).toBe(2026);
		expect(promotionFiscalYearOf(jst('2026-02-15T00:00:00Z'), 1)).toBe(2026);
		expect(promotionFiscalYearOf(jst('2026-02-15T00:00:00Z'), 3)).toBe(2026);
	});
});
