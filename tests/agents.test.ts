import { describe, it, expect } from 'vitest';
import { commissionAmount, quarterDueOn, addMonths } from '../shared/agents';
describe('Referral contract calculations', () => {
  it('applies 7% to collected fees without dividing by four, and 3.5% on renewals', () => {
    expect(commissionAmount(8000000, 700)).toBe(560000);
    expect(commissionAmount(2000000, 700)).toBe(140000);
    expect(commissionAmount(2000000, 350)).toBe(70000);
    expect(commissionAmount(-2000000, 350)).toBe(-70000);
  });
  it('uses quarter end plus 30 days and handles leap-day renewal anniversaries', () => {
    expect(quarterDueOn('2026-10-05')).toBe('2027-01-30');
    expect(quarterDueOn('2026-03-31')).toBe('2026-04-30');
    expect(addMonths('2024-02-29', 24)).toBe('2026-02-28');
  });
});
