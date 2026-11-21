import { expect, it } from 'vitest';
import { calculateSettlement, settlementPeriod } from '../shared/agent-settlements';
import { earlyReturnPricing } from '../shared/amendments';
import { dayCount, type Guarantee } from '../shared/domain';
import { readVatHistory } from '../server/vat';

it('matches the client quarterly examples and uses the calendar cutoff', () => {
  const oct = {
    issuedOn: '2026-10-01',
    contractedEnd: '2027-09-30',
    closedOn: null,
    rateBps: 1000,
    baseAtEndMinor: 10_000_000,
    baseAtPreviousMinor: 10_000_000,
  };
  const nov = { ...oct, issuedOn: '2026-11-01', contractedEnd: '2027-10-31' };
  const q4 = settlementPeriod('2026-11', 'quarterAccrued');
  expect(q4).toEqual({ startsOn: '2026-10-01', endsOn: '2026-12-31', previousEnd: '2026-09-30' });
  expect(calculateSettlement(oct, q4, 'quarterAccrued').periodMinor).toBe(250_000);
  expect(calculateSettlement(nov, q4, 'quarterAccrued').periodMinor).toBe(166_667);
  expect(calculateSettlement(oct, q4, 'quarterFull').periodMinor).toBe(1_000_000);
  const nextQuarter = settlementPeriod('2027-01', 'quarterAccrued');
  expect(calculateSettlement(oct, nextQuarter, 'quarterAccrued').periodMinor).toBe(250_000);
  expect(calculateSettlement(oct, nextQuarter, 'quarterFull').periodMinor).toBe(0);
  expect(
    calculateSettlement(oct, settlementPeriod('2026-10', 'monthly'), 'monthly').periodMinor,
  ).toBe(83_333);
  expect(
    calculateSettlement(oct, settlementPeriod('2026-10', 'bimonthly'), 'bimonthly').periodMinor,
  ).toBe(83_333);
  expect(
    calculateSettlement(oct, settlementPeriod('2026-11', 'bimonthly'), 'bimonthly').periodMinor,
  ).toBe(166_667);
  expect(
    calculateSettlement(oct, settlementPeriod('2026-09', 'quarterAccrued'), 'quarterAccrued')
      .periodMinor,
  ).toBe(0);
});

it('retains the minimum and document fee in an early return', () => {
  const g = {
    startsOn: '2026-01-01',
    pricing: {
      days: dayCount('2026-01-01', '2026-12-31'),
      feeMinor: 100_000,
      minFeeMinor: 20_000,
      documentFeeMinor: 5_000,
      vatBps: 1800,
    },
  } as Guarantee;
  const refundPricing = earlyReturnPricing(g, '2026-02-01');
  expect(refundPricing.feeMinor).toBe(20_000);
  expect(refundPricing.documentFeeMinor).toBe(5_000);
  expect(refundPricing.totalMinor).toBe(29_500);
});

it('parses a dated VAT change and requires the published anchor', () => {
  const html =
    '<ul><li>1.1.28 עלה המע"מ מ-18% ל-19%</li><li><a>1.1.25 עלה המע"מ ל-18%</a></li></ul>';
  expect(readVatHistory(html).get('2028-01-01')).toBe(1900);
  expect(() => readVatHistory('<html>Service unavailable</html>')).toThrow('anchor missing');
});
