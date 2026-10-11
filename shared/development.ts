export const industrySectors = [
  'תעשייה וחרושת',
  'בינוי ונדל״ן',
  'מסחר',
  'מידע ותקשורת',
  'שירותים ציבוריים וקהילתיים',
  'חשמל',
  'חקלאות',
  'תחבורה ואחסנה דואר ובלדרות',
  'מים',
  'כרייה וחציבה',
  'שירותים פיננסיים',
  'שירותים עסקיים אחרים',
  'אנשים פרטיים - לדיור',
  'אנשים פרטיים - אחר',
  'בתי מלון ושירותי אירוח ואוכל',
  'אחר',
] as const;

/** Calendar month subtraction clamps March 31 to February's final day. */
export function defaultAlertOn(endsOn: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(endsOn)) return '';
  const [year, month, day] = endsOn.split('-').map(Number);
  const lastDay = new Date(Date.UTC(year, month - 1, 0));
  const date = new Date(
    Date.UTC(lastDay.getUTCFullYear(), lastDay.getUTCMonth(), Math.min(day, lastDay.getUTCDate())),
  );
  return date.toISOString().slice(0, 10);
}

export interface DocumentFeeTier {
  upToMinor: number | null;
  rateBps: number;
}
export function documentFeeFor(
  principalMinor: number,
  fallback: number,
  tiers: DocumentFeeTier[] = [],
) {
  const tier = tiers.find((t) => t.upToMinor === null || principalMinor <= t.upToMinor);
  return tier ? Math.round((principalMinor * tier.rateBps) / 10000) : fallback;
}
