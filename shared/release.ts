import type { Guarantee } from './domain';

/** Full claim days run through the end of the final day, in the business timezone. */
export function releaseEligibleOn(g: Pick<Guarantee, 'endsOn' | 'claimDays' | 'releaseOn'>) {
  const afterClaims = new Date(Date.parse(g.endsOn) + (g.claimDays + 1) * 86_400_000)
    .toISOString()
    .slice(0, 10);
  return afterClaims > g.releaseOn ? afterClaims : g.releaseOn;
}

export const isReleaseAction = (action: string) => action === 'return' || action === 'settleClaim';
