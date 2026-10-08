import { describe, it, expect } from 'vitest';
import { price } from '../shared/domain';
import { selectPricingRules, type PricingRule } from '../shared/pricing';
import { parseCbs } from '../server/indexation';
const rule = (changes: Partial<PricingRule>): PricingRule => ({
  id: 'r',
  name: 'rule',
  priority: 10,
  mode: 'replace',
  type: '',
  minDays: 1,
  maxDays: 3650,
  minUtilizationBps: 0,
  maxUtilizationBps: 10000,
  annualRateBps: 120,
  ...changes,
});
describe('Contractual calculation rules', () => {
  it('selects the highest-priority applicable alternative and adds cumulative rules', () => {
    const rules = [
      rule({ id: 'low', priority: 20, annualRateBps: 110 }),
      rule({ id: 'type', type: 'performance', priority: 1, annualRateBps: 90 }),
      rule({ id: 'add', mode: 'add', annualRateBps: 25 }),
      rule({ id: 'irrelevant', maxDays: 20 }),
    ];
    const p = selectPricingRules(rules, 150, 'performance', 366, 5000);
    expect(p.rate).toBe(115);
    expect(p.applied.map((r) => r.id)).toEqual(['type', 'add']);
  });
  it('uses the configured day basis and utilization after the request with an immutable rule snapshot', () => {
    const f = {
      annualRateBps: 200,
      minFeeMinor: 0,
      documentFeeMinor: 0,
      vatBps: 1800,
      pricingBasis: 366 as const,
      utilizationTiming: 'after' as const,
      limitMinor: 1000000,
      activeMinor: 400000,
      reservedMinor: 0,
      pricingRules: [rule({ minUtilizationBps: 5000, annualRateBps: 100 })],
    };
    const p = price(100000, '2024-01-01', '2024-12-31', f, 'performance');
    expect(p.feeMinor).toBe(1000);
    expect(p.utilizationBps).toBe(5000);
    expect(p.basis).toBe(366);
    const snapshot = JSON.parse(JSON.stringify(p));
    f.pricingRules[0].annualRateBps = 500;
    expect(snapshot.annualRateBps).toBe(100);
  });
  it('parses verified CBS series/base/month data and rejects the wrong series or zero values', () => {
    const payload = {
      month: [
        {
          code: 240010,
          name: 'Roads',
          date: [{ year: 2026, month: 8, currBase: { baseDesc: '2024 average', value: 105.8 } }],
        },
      ],
    };
    expect(parseCbs(payload, '240010').values[0]).toEqual({
      period: '2026-08',
      base: '2024 average',
      value: 105.8,
    });
    expect(() => parseCbs(payload, '200010')).toThrow();
    payload.month[0].date[0].currBase.value = 0;
    expect(() => parseCbs(payload, '240010')).toThrow();
  });
});
