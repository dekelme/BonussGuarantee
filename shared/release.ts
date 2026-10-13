import type { Guarantee } from './domain';

/** Unclaimed guarantees release after the inclusive expiry day; claims retain their reviewed release period. */
export function releaseEligibleOn(
  g: Pick<Guarantee, 'endsOn' | 'claimDays' | 'releaseOn'> & Partial<Pick<Guarantee, 'status'>>,
) {
  if (g.status !== 'claimed')
    return new Date(Date.parse(g.endsOn) + 86_400_000).toISOString().slice(0, 10);
  const afterClaims = new Date(Date.parse(g.endsOn) + (g.claimDays + 1) * 86_400_000)
    .toISOString()
    .slice(0, 10);
  return afterClaims > g.releaseOn ? afterClaims : g.releaseOn;
}

export const isReleaseAction = (action: string) => action === 'return' || action === 'settleClaim';
