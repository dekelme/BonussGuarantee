import { describe, expect, it } from 'vitest';
import { releaseEligibleOn } from '../shared/release';
import { availableActions, nextStatus } from '../shared/domain';

describe('Automatic expiry and reviewed claim release policy', () => {
  it('requires the day after the full claim period, including leap days and zero-day claims', () => {
    expect(
      releaseEligibleOn({
        endsOn: '2028-02-28',
        status: 'claimed',
        claimDays: 1,
        releaseOn: '2028-02-28',
      }),
    ).toBe('2028-03-01');
    expect(
      releaseEligibleOn({
        endsOn: '2026-12-31',
        status: 'claimed',
        claimDays: 0,
        releaseOn: '2026-12-31',
      }),
    ).toBe('2027-01-01');
    expect(
      releaseEligibleOn({
        endsOn: '2026-01-01',
        status: 'claimed',
        claimDays: 1,
        releaseOn: '2026-02-01',
      }),
    ).toBe('2026-02-01');
  });
  it('unclaimed expiry ignores claim days and a later planned release date', () => {
    expect(
      releaseEligibleOn({
        endsOn: '2026-12-31',
        claimDays: 30,
        releaseOn: '2027-02-01',
        status: 'active',
      }),
    ).toBe('2027-01-01');
  });
  it('business managers and administrators can close a claimed guarantee and release capacity', () => {
    expect(nextStatus('claimed', 'settleClaim', 'manager')).toBe('returned');
    expect(nextStatus('claimed', 'settleClaim', 'admin')).toBe('returned');
    for (const role of ['operator', 'approver', 'viewer'] as const)
      expect(availableActions('claimed', role)).not.toContain('settleClaim');
    expect(() => nextStatus('active', 'settleClaim', 'manager')).toThrow();
  });
});
