/** Rates from the supplied page 9. Finance parameters for the full capital formula remain outstanding. */
export const creditClasses = {
  commitment_short: { name: 'התחייבות אשראי הניתנת לביטול ללא תנאי / עד שנה', bps: 2000 },
  commitment_long: { name: 'התחייבות אשראי מעל שנה', bps: 5000 },
  future_transactions: { name: 'עסקאות עתידיות', bps: 2000 },
  tender: {
    name: 'סיווג קודם: עסקאות עתידיות / מכרז — נדרש סיווג מחדש',
    bps: 2000,
    requiresReview: true,
  },
  formal: { name: 'ערבות פורמלית: בית משפט, היתר בנייה או רישום', bps: 2000 },
  performance: { name: 'ערבות ביצוע / התחייבות לפירעון צ׳ק', bps: 5000 },
  foreign_security: { name: 'ערבות להזמנת ניירות ערך מהסוג המוצע לציבור בישראל', bps: 5000 },
  credit: { name: 'ערבות להבטחת אשראי, תשלום לספק או שכר דירה', bps: 10000 },
  credit_card: { name: 'התחייבות בכרטיסי אשראי מעל המסגרת המאושרת', bps: 10000 },
  no_term: { name: 'אשראי ללא מועד פירעון או תנאי סילוק ברורים', bps: 10000 },
  demand_received: { name: 'התחייבות שהתקבלה דרישה לתשלומה / פירעון שיק', bps: 10000 },
  demand_guarantee: { name: 'ערבות ביצוע לפי חוק המכר דירות, הבטחת השקעות', bps: 12500 },
} as const;
export type CreditClass = keyof typeof creditClasses;
export function creditConversion(exposureMinor: number, classification: string, insuredMinor = 0) {
  const category = Object.hasOwn(creditClasses, classification)
    ? creditClasses[classification as CreditClass]
    : undefined;
  if (!category || ('requiresReview' in category && category.requiresReview)) return null;
  if (
    !Number.isSafeInteger(exposureMinor) ||
    !Number.isSafeInteger(insuredMinor) ||
    insuredMinor < 0 ||
    insuredMinor > exposureMinor
  )
    throw new Error('סכום הכיסוי הביטוחי אינו תקין');
  return Math.round(((exposureMinor - insuredMinor) * category.bps + insuredMinor * 1000) / 10000);
}
export interface CreditRow {
  id: string;
  name: string;
  kind: 'guarantee' | 'facility';
  companyName: string;
  exposureMinor: number;
  creditClass: string;
  insuredMinor: number;
  convertedMinor: number | null;
  version: number;
}
export interface CreditReport {
  calculationStatus?: 'partial';
  capitalRequirementMinor?: null;
  asOf: string;
  rows: CreditRow[];
  exposureMinor: number;
  convertedMinor: number;
  unclassifiedMinor: number;
  unclassifiedCount: number;
}
