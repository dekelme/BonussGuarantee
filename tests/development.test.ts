import { describe, it, expect } from 'vitest';
import { defaultAlertOn, documentFeeFor } from '../shared/development';
import { creditConversion } from '../shared/credit-conversion';
import { price } from '../shared/domain';
import { selectPricingRules } from '../shared/pricing';
describe('Development comments: financial and calendar rules', () => {
  it('sets alerts one calendar month before expiry and clamps month ends', () => {
    expect(defaultAlertOn('2026-03-31')).toBe('2026-02-28');
    expect(defaultAlertOn('2028-03-31')).toBe('2028-02-29');
    expect(defaultAlertOn('2027-01-15')).toBe('2026-12-15');
  });
  it('applies each document-fee rate to the whole principal at exact tier boundaries', () => {
    const tiers = [
      { upToMinor: 30000000, rateBps: 22 },
      { upToMinor: 100000000, rateBps: 20 },
      { upToMinor: null, rateBps: 18 },
    ];
    expect(documentFeeFor(30000000, 0, tiers)).toBe(66000);
    expect(documentFeeFor(30000001, 0, tiers)).toBe(60000);
    expect(documentFeeFor(100000000, 0, tiers)).toBe(200000);
    expect(documentFeeFor(100000001, 0, tiers)).toBe(180000);
  });
  it('uses 360 days by default while preserving explicit 365-day terms', () => {
    const f = { annualRateBps: 150, minFeeMinor: 0, documentFeeMinor: 0, vatBps: 0 };
    expect(price(1000000, '2027-01-01', '2027-12-31', f).feeMinor).toBe(15208);
    expect(price(1000000, '2027-01-01', '2027-12-31', { ...f, pricingBasis: 365 }).feeMinor).toBe(
      15000,
    );
  });
  it('changes utilization tiers at one agorot above ten million, independently of rounded ratios', () => {
    const base = {
      priority: 0,
      mode: 'replace' as const,
      type: '',
      minDays: 1,
      maxDays: 3650,
      minUtilizationBps: 0,
      maxUtilizationBps: 10000,
    };
    const rules = [
      { ...base, id: 'a', name: 'Lower', annualRateBps: 150, maxUtilizationMinor: 1000000000 },
      { ...base, id: 'b', name: 'Upper', annualRateBps: 130, minUtilizationMinor: 1000000001 },
    ];
    expect(selectPricingRules(rules, 200, 'performance', 365, 5000, 1000000000).rate).toBe(150);
    expect(selectPricingRules(rules, 200, 'performance', 365, 5000, 1000000001).rate).toBe(130);
  });
  it('uses the supplied factors but excludes insurance and ambiguous historical classifications', () => {
    expect(creditConversion(100000, 'demand_guarantee')).toBe(125000);
    expect(creditConversion(100000, 'performance', 20000)).toBeNull();
    for (const old of ['formal', 'credit_card', 'no_term', 'demand_received'])
      expect(creditConversion(100000, old)).toBeNull();
    expect(creditConversion(100000, 'formal_contract')).toBe(20000);
    expect(creditConversion(100000, 'documentary_credit')).toBe(100000);
    expect(creditConversion(100000, '')).toBeNull();
    expect(creditConversion(100000, 'future_transactions')).toBe(20000);
    expect(creditConversion(100000, 'tender')).toBeNull();
    expect(() => creditConversion(100000, 'credit', 100001)).toThrow();
  });
});
