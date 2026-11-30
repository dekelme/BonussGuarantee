import { z } from 'zod';
import { dayCount, price, type Guarantee, type Pricing, type DocumentLink } from './domain';

export const amendmentStatuses = {
  draft: 'טיוטה',
  approval: 'באישור',
  payment: 'ממתין להתחשבנות',
  ready: 'מוכן להשלמה',
  applied: 'הושלם',
  rejected: 'נדחה',
  cancelled: 'בוטל',
} as const;
export type AmendmentStatus = keyof typeof amendmentStatuses;
export const amendmentSchema = z
  .object({
    kind: z.enum(['amend', 'earlyReturn']),
    principalMinor: z.number().int().positive().max(1_000_000_000_000),
    endsOn: z.iso.date(),
    releaseOn: z.iso.date(),
    wording: z.string().trim().max(24000),
    reason: z.string().trim().min(3).max(2000),
  })
  .refine((x) => x.releaseOn >= x.endsOn, { message: 'שחרור צפוי חייב להיות לאחר סיום התוקף' });
export type AmendmentInput = z.infer<typeof amendmentSchema>;
export interface Amendment {
  id: string;
  requestId: string;
  kind: 'amend' | 'earlyReturn';
  status: AmendmentStatus;
  version: number;
  baseVersion: number;
  before: Guarantee;
  proposed: AmendmentInput;
  suggestedPricing: Pricing;
  approvedPricing: Pricing | null;
  paidBeforeMinor: number | null;
  deltaMinor: number | null;
  createdBy: string;
  creatorName: string;
  approvedBy: string | null;
  requestDocumentId: string | null;
  draftDocumentId: string | null;
  draftSourceId: string | null;
  approvalReason: string | null;
  approvalReference: string | null;
  settlementReference: string | null;
  createdAt: string;
  updatedAt: string;
  documents: DocumentLink[];
  underwritingJson: string | null;
  physicalReturnedOn: string | null;
  physicalReturnReference: string | null;
  beneficiaryCancellationDocumentId: string | null;
  refundVerifiedBy: string | null;
  returnOn: string | null;
  settlementKind: 'cash' | 'credit' | null;
}

export const amendmentWordingTemplates = {
  'amendment-extension': 'הארכת תוקף',
  'amendment-amount': 'שינוי סכום',
  'amendment-both': 'שינוי סכום ותוקף',
} as const;
export type AmendmentWordingTemplate = keyof typeof amendmentWordingTemplates;

export function amendmentWordingTemplate({
  kind,
  before,
  proposed,
}: Amendment): AmendmentWordingTemplate | null {
  if (kind !== 'amend' || before.fronterId || before.externalNumber || before.currency !== 'ILS')
    return null;
  if (proposed.endsOn < before.endsOn) return null;
  const extendsTerm = proposed.endsOn > before.endsOn;
  const changesAmount = proposed.principalMinor !== before.principalMinor;
  if (extendsTerm) return changesAmount ? 'amendment-both' : 'amendment-extension';
  return changesAmount ? 'amendment-amount' : null;
}

export function earlyReturnPricing(g: Guarantee, returnedOn: string): Pricing {
  const original = g.pricing;
  const days = Math.max(0, Math.min(original.days, dayCount(g.startsOn, returnedOn)));
  const prorated = Math.round((original.feeMinor * days) / Math.max(1, original.days));
  const minimum = Math.min(
    original.feeMinor,
    original.minFeeMinor ?? (original.minimumApplied ? original.feeMinor : 0),
  );
  const feeMinor = Math.max(minimum, prorated);
  const vatMinor = Math.round(((feeMinor + original.documentFeeMinor) * original.vatBps) / 10000);
  return {
    ...original,
    days,
    endsOn: returnedOn,
    feeMinor,
    calculatedMinor: prorated,
    minimumApplied: feeMinor > prorated,
    vatMinor,
    totalMinor: feeMinor + original.documentFeeMinor + vatMinor,
  };
}

export function amendmentComparison(g: Guarantee, x: AmendmentInput): Pricing {
  if (x.kind === 'earlyReturn') return { ...g.pricing };
  return price(x.principalMinor, g.startsOn, x.endsOn, {
    annualRateBps: g.pricing.annualRateBps,
    pricingBasis: g.pricing.basis,
    minFeeMinor: g.pricing.minFeeMinor ?? (g.pricing.minimumApplied ? g.pricing.feeMinor : 0),
    documentFeeMinor: g.pricing.documentFeeMinor,
    minDocumentFeeMinor: g.pricing.minDocumentFeeMinor ?? 0,
    vatBps: g.pricing.vatBps,
  });
}
export function approvedAmendmentPricing(
  g: Guarantee,
  x: AmendmentInput,
  feeMinor: number,
  additionalDocumentFeeMinor: number,
  minimumFeeMinor = g.pricing.minFeeMinor ?? (g.pricing.minimumApplied ? g.pricing.feeMinor : 0),
  minimumDocumentFeeMinor = g.pricing.minDocumentFeeMinor ?? 0,
): Pricing {
  minimumFeeMinor = Math.max(
    minimumFeeMinor,
    g.pricing.minFeeMinor ?? (g.pricing.minimumApplied ? g.pricing.feeMinor : 0),
  );
  feeMinor = Math.max(feeMinor, minimumFeeMinor);
  const p = amendmentComparison(g, x),
    documentFeeMinor =
      g.pricing.documentFeeMinor +
      Math.max(additionalDocumentFeeMinor, x.kind === 'amend' ? minimumDocumentFeeMinor : 0);
  const vatMinor = Math.round(((feeMinor + documentFeeMinor) * g.pricing.vatBps) / 10000);
  return {
    ...p,
    principalMinor: x.principalMinor,
    days: dayCount(g.startsOn, x.endsOn),
    feeMinor,
    minFeeMinor: minimumFeeMinor,
    minDocumentFeeMinor: minimumDocumentFeeMinor,
    documentFeeMinor,
    vatMinor,
    totalMinor: feeMinor + documentFeeMinor + vatMinor,
  };
}
export const amendmentDocumentKinds = [
  'טופס בקשת שינוי חתום',
  'טיוטת שינוי',
  'אישור נוסח שינוי חתום',
  'נספח עמלות שינוי',
  'נספח עמלות שינוי חתום',
  'שינוי סופי',
  'מסמך ביטול ממוטב / מנפיק',
  'מכתב ביטול מהמוטב',
  'אישור החזרת ערבות פיזית',
] as const;
