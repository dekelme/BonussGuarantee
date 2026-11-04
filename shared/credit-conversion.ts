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
  formal: { name: 'סיווג קודם: ערבות פורמלית — נדרש סיווג מחדש', bps: 2000, requiresReview: true },
  formal_contract: {
    name: 'ערבות פורמלית: בית משפט, הבטחת עריכת חוזה, טיב עבודה או תיקונים',
    bps: 2000,
  },
  performance: { name: 'ערבות ביצוע / התחייבות לפירעון צ׳ק', bps: 5000 },
  foreign_security: { name: 'ערבות להזמנת ניירות ערך מהסוג המוצע לציבור בישראל', bps: 5000 },
  credit: { name: 'ערבות להבטחת אשראי, תשלום לספק או שכר דירה', bps: 10000 },
  credit_card: {
    name: 'סיווג קודם: כרטיסי אשראי — נדרש סיווג מחדש',
    bps: 10000,
    requiresReview: true,
  },
  no_term: {
    name: 'סיווג קודם: אשראי ללא מועד — נדרש סיווג מחדש',
    bps: 10000,
    requiresReview: true,
  },
  demand_received: {
    name: 'סיווג קודם: דרישת תשלום / שיק — נדרש סיווג מחדש',
    bps: 10000,
    requiresReview: true,
  },
  card_committed: {
    name: 'התחייבויות בכרטיסי אשראי בגין סכומים שהלקוחות התחייבו בהם וטרם נפרעו',
    bps: 10000,
  },
  documentary_credit: { name: 'אשראי תעודות פתוח שאינו מקנה שליטה בסחורה', bps: 10000 },
  demand_payable: {
    name: 'התחייבות שהתקבלה דרישה לתשלומה וניתנת לפירעון על פי דרישת המוטב בתוך תקופה מוגדרת',
    bps: 10000,
  },
  demand_guarantee: { name: 'ערבות ביצוע לפי חוק המכר דירות, הבטחת השקעות', bps: 12500 },
} as const;
export type CreditClass = keyof typeof creditClasses;
export function isSelectableCreditClass(classification: string): classification is CreditClass {
  return (
    Object.hasOwn(creditClasses, classification) &&
    !('requiresReview' in creditClasses[classification as CreditClass])
  );
}
export function creditConversionMissingReason(
  classification: string,
  insuredMinor: number,
): string | null {
  if (!isSelectableCreditClass(classification)) return 'נדרש סיווג חשיפה מעודכן';
  if (insuredMinor > 0) return 'ממתין להנחיות כספים לגבי השפעת הכיסוי הביטוחי';
  return null;
}
export function creditConversion(exposureMinor: number, classification: string, insuredMinor = 0) {
  const category = Object.hasOwn(creditClasses, classification)
    ? creditClasses[classification as CreditClass]
    : undefined;
  if (!category || ('requiresReview' in category && category.requiresReview)) return null;
  if (
    !Number.isSafeInteger(exposureMinor) ||
    exposureMinor < 0 ||
    !Number.isSafeInteger(insuredMinor) ||
    insuredMinor < 0 ||
    insuredMinor > exposureMinor
  )
    throw new Error('סכום הכיסוי הביטוחי אינו תקין');
  // The supplied table's 10% is a concentration threshold, not an insurance factor.
  // Preserve insurance data but do not invent its effect on the capital calculation.
  if (insuredMinor > 0) return null;
  return Math.round((exposureMinor * category.bps) / 10000);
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
  missingReason?: string | null;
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
