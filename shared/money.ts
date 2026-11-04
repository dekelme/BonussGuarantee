/** Parse a grouped decimal amount without floating-point rounding. */
export function minorFromInput(value: string) {
  const clean = value.replaceAll(',', '').trim();
  if (!/^\d+(\.\d{1,2})?$/.test(clean)) throw new Error('יש להזין סכום תקין');
  const [whole, fraction = ''] = clean.split('.');
  const minor = Number(BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0')));
  if (!Number.isSafeInteger(minor)) throw new Error('סכום גדול מדי');
  return minor;
}
/** Integer rounding, half away from zero, shared by receipts, refunds and fixtures. */
export function commissionAmount(baseMinor: number, rateBps: number) {
  const amount = (BigInt(Math.abs(baseMinor)) * BigInt(rateBps) + 5000n) / 10000n;
  return Number(amount) * Math.sign(baseMinor);
}

/** Formats an editable decimal without rounding away incomplete fractional input. */
export function groupDecimalInput(raw: string) {
  const [integer, decimal] = raw.split('.');
  return (
    integer.replace(/\B(?=(\d{3})+(?!\d))/g, ',') + (decimal === undefined ? '' : `.${decimal}`)
  );
}
