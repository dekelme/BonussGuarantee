/** Integer rounding, half away from zero, shared by receipts, refunds and fixtures. */
export function commissionAmount(baseMinor: number, rateBps: number) {
  const amount = (BigInt(Math.abs(baseMinor)) * BigInt(rateBps) + 5000n) / 10000n;
  return Number(amount) * Math.sign(baseMinor);
}
