import { z } from 'zod';
import { selectPricingRules, type ExtensionDiscount, type PricingRule } from './pricing';
import { documentFeeFor, type DocumentFeeTier } from './development';

export const guaranteeTypes = {
  performance: 'ביצוע',
  tender: 'מכרז',
  advance: 'מקדמה',
  quality: 'טיב',
  rent: 'שכירות',
  workforce: 'כוח אדם',
  tax: 'מיסים',
  payment: 'תשלום',
  other: 'אחר',
} as const;
export type GuaranteeType = keyof typeof guaranteeTypes;
export const statuses = {
  draft: 'טיוטה',
  approval: 'באישור',
  payment: 'ממתינה לתשלום',
  ready: 'מוכנה להנפקה',
  active: 'פעילה',
  expired: 'פקעה',
  returned: 'הוחזרה',
  claimed: 'חולטה',
  cancelled: 'בוטלה',
} as const;
export type Status = keyof typeof statuses;
export const pipeline: Status[] = ['draft', 'approval', 'payment', 'ready', 'active'];
export const roleLabels = {
  viewer: 'צפייה',
  operator: 'תפעול',
  approver: 'מאשר',
  manager: 'מנהל',
  admin: 'מנהל מערכת',
} as const;
export type Role = keyof typeof roleLabels;
export interface User {
  id: string;
  name: string;
  email: string;
  role: Role;
  canUnderwrite?: number;
  canReviewLegal?: number;
}
export interface Company {
  active?: number;
  version?: number;
  id: string;
  name: string;
  registration: string;
  groupName: string;
  parentId: string | null;
  industry: string;
}
export interface Beneficiary {
  active?: number;
  version?: number;
  id: string;
  name: string;
  kind: 'private' | 'government' | 'other';
  registration: string;
  address: string;
}
export interface Fronter {
  limitMinor?: number;
  annualRateBps?: number;
  documentFeeMinor?: number;
  active?: number;
  version?: number;
  id: string;
  name: string;
}
export interface Facility {
  claimHold?: number;
  startsOn?: string | null;
  kind?: 'credit' | 'standalone';
  documentFeeTiers?: DocumentFeeTier[];
  startApprovedBy?: string | null;
  startApprovalReason?: string;
  companyGroup?: string;
  committeeRequired?: number;
  committee?: {
    id: string;
    approvedOn: string;
    expiresOn: string;
    limitMinor: number;
    restrictions: string;
  } | null;
  pricingRules?: PricingRule[];
  pricingBasis?: 360 | 365 | 366;
  utilizationTiming?: 'before' | 'after';
  insuredMinor?: number;
  underwritingNotes?: string;
  id: string;
  name: string;
  companyId: string;
  companyName: string;
  limitMinor: number;
  currency: string;
  expiresOn: string;
  status: string;
  minMinor: number;
  maxMinor: number;
  maxDays: number;
  allowedTypes: GuaranteeType[];
  annualRateBps: number;
  minFeeMinor: number;
  documentFeeMinor: number;
  minDocumentFeeMinor?: number;
  maxDocumentFeeMinor?: number | null;
  extensionGuaranteeDiscountBps?: number;
  extensionDocumentDiscountBps?: number;
  vatBps: number;
  activeMinor: number;
  reservedMinor: number;
  availableMinor: number;
  exposureMinor: number;
  companyIds: string[];
  version: number;
}
export interface Pricing {
  extensionDiscount?: ExtensionDiscount;
  manualFee?: { amountMinor: number; reason: string };
  startsOn?: string;
  endsOn?: string;
  minFeeMinor?: number;
  principalMinor: number;
  days: number;
  annualRateBps: number;
  basis: 360 | 365 | 366;
  appliedRules?: PricingRule[];
  utilizationBps?: number;
  utilizationTiming?: 'before' | 'after';
  calculatedMinor: number;
  minimumApplied: boolean;
  feeMinor: number;
  documentFeeMinor: number;
  minDocumentFeeMinor?: number;
  maxDocumentFeeMinor?: number | null;
  vatBps: number;
  vatMinor: number;
  totalMinor: number;
}
export function withManualFee(pricing: Pricing, manualFee?: Pricing['manualFee'] | null): Pricing {
  const { manualFee: _previousFee, ...base } = pricing;
  const minFeeMinor = base.minFeeMinor ?? (base.minimumApplied ? base.feeMinor : 0);
  const feeMinor = manualFee?.amountMinor ?? Math.max(base.calculatedMinor, minFeeMinor);
  const subtotal = feeMinor + base.documentFeeMinor;
  const vatMinor = Math.round((subtotal * base.vatBps) / 10000);
  return {
    ...base,
    ...(manualFee ? { manualFee } : {}),
    feeMinor,
    minFeeMinor,
    minimumApplied: !manualFee && feeMinor > base.calculatedMinor,
    vatMinor,
    totalMinor: subtotal + vatMinor,
  };
}
export interface Guarantee {
  ownerId?: string;
  ownerName?: string;
  facilityKind?: 'credit' | 'standalone';
  outsideCompanyAcknowledged?: number;
  industrySector?: string;
  industryOther?: string;
  creditClass?: string;
  guarantorId?: string | null;
  guarantorName?: string | null;
  guarantorRegistration?: string | null;
  groupSnapshot?: string | null;
  alertOn?: string | null;
  issuedAt?: string | null;
  committeeApprovalId?: string | null;
  committeeReviewReference?: string;
  createdBy?: string;
  id: string;
  number: string | null;
  reservedNumber?: string | null;
  paymentDeferred?: number;
  capacityException?: 'none' | 'requested' | 'approved';
  externalNumber: string;
  companyId: string;
  companyName: string;
  facilityId: string;
  facilityName: string;
  beneficiaryId: string;
  beneficiaryName: string;
  additionalBeneficiaryIds?: string[];
  type: GuaranteeType;
  status: Status;
  principalMinor: number;
  indexedMinor: number;
  startsOn: string;
  endsOn: string;
  releaseOn: string;
  claimDays: number;
  currency: string;
  contractNumber: string;
  folderUrl: string;
  crmReference: string;
  notes: string;
  pricing: Pricing;
  createdAt: string;
  version: number;
  releasedAt: string | null;
  fronterId: string | null;
}
export interface AuditEvent {
  id: string;
  entityId: string;
  entityType: string;
  actor: string;
  action: string;
  beforeJson: string | null;
  afterJson: string | null;
  reason: string;
  createdAt: string;
}
export interface DocumentLink {
  actorId: string;
  notes: string;
  id: string;
  entityId: string;
  name: string;
  kind: string;
  url: string;
  version: number;
  createdAt: string;
  actor: string;
}
export interface Alert {
  id: string;
  entityId: string;
  title: string;
  detail: string;
  severity: 'warning' | 'danger' | 'info';
  dueOn: string;
  owner: string;
}
export interface Bootstrap {
  paymentTransferEditable?: boolean;
  vatBps?: number;
  vatSync?: { checkedAt: string; succeeded: number } | null;
  industrySectors?: string[];
  user: User;
  demo: boolean;
  companies: Company[];
  beneficiaries: Beneficiary[];
  fronters: Fronter[];
  facilities: Facility[];
}
export interface Portfolio {
  activeFacilityCount: number;
  totalFacilitiesMinor: number;
  activeMinor: number;
  reservedMinor: number;
  availableMinor: number;
  exposureMinor: number;
  activeCount: number;
  pipelineCount: number;
  durationYears: number;
  asOf: string;
  byType: { type: GuaranteeType; amount: number }[];
  runoff: { label: string; principal: number; exposure: number }[];
  recent: Guarantee[];
  alerts: Alert[];
}

const text = z.string().trim().min(1, 'שדה חובה').max(200);
const day = z.iso.date({ error: 'יש להזין תאריך תקין' });
const amount = z.number().int().positive().max(1_000_000_000_000);
export const isNetworkPath = (v: string) =>
  /^\\\\[^\\/]+\\[^\\/]+(?:\\.*)?$/.test(v) || /^[a-zA-Z]:\\[^\\]+/.test(v);
export const safeUrl = z
  .string()
  .trim()
  .max(2000)
  .refine((v) => {
    if (!v || isNetworkPath(v)) return true;
    try {
      return new URL(v).protocol === 'https:';
    } catch {
      return false;
    }
  }, 'יש להזין קישור HTTPS או נתיב רשת מלא');
export const requestSchema = z
  .object({
    guarantorId: text.nullable().optional(),
    alertOn: day.nullable().optional(),
    groupOverride: z.string().trim().min(1).max(200).optional(),
    groupOverrideReason: z.string().trim().min(3).max(2000).optional(),
    companyId: text,
    ownerId: text.optional(),
    outsideCompanyAcknowledged: z
      .union([z.boolean(), z.literal(0).transform(() => false), z.literal(1).transform(() => true)])
      .default(false),
    industrySector: z.string().max(200).default(''),
    industryOther: z.string().max(200).default(''),
    creditClass: z.string().max(100).default(''),
    facilityId: z.string().max(200),
    capacityExceptionAcknowledged: z.boolean().optional(),
    standaloneTerms: z
      .object({
        annualRateBps: z.number().int().min(0).max(10000),
        minFeeMinor: z.number().int().min(0),
        documentFeeMinor: z.number().int().min(0),
        minDocumentFeeMinor: z.number().int().min(0).default(0),
        vatBps: z.number().int().min(0).max(10000).optional(),
      })
      .optional(),
    beneficiaryId: text,
    additionalBeneficiaryIds: z.array(text).max(2).optional(),
    initialIndexBaseId: text.nullable().optional(),
    initialIndexComponents: z
      .array(
        z.object({
          baseValueId: text.nullable(),
          weightBps: z.number().int().positive().max(10000),
        }),
      )
      .max(8)
      .refine(
        (parts) =>
          !parts.length ||
          (new Set(parts.map((part) => part.baseValueId)).size === parts.length &&
            parts.reduce((sum, part) => sum + part.weightBps, 0) === 10000),
        'יש לבחור רכיבים שונים במשקל כולל של 100%',
      )
      .optional(),
    manualFee: z
      .object({
        amountMinor: z.number().int().min(0).max(1_000_000_000_000),
        reason: z.string().trim().min(3).max(1000),
      })
      .nullable()
      .optional(),
    formDraftId: z.uuid().optional(),
    type: z.enum(Object.keys(guaranteeTypes) as [GuaranteeType, ...GuaranteeType[]]),
    principalMinor: amount,
    startsOn: day,
    endsOn: day,
    releaseOn: day,
    claimDays: z.number().int().min(0).max(365),
    contractNumber: z.string().max(100).default(''),
    folderUrl: safeUrl.default(''),
    crmReference: z.string().max(200).default(''),
    notes: z.string().max(3000).default(''),
    fronterId: z.string().nullable().default(null),
  })
  .refine(
    (v) =>
      new Set([v.beneficiaryId, ...(v.additionalBeneficiaryIds ?? [])]).size ===
      1 + (v.additionalBeneficiaryIds?.length ?? 0),
    { message: 'יש לבחור מוטבים שונים', path: ['additionalBeneficiaryIds'] },
  )
  .refine((v) => v.endsOn >= v.startsOn, { message: 'סיום התוקף קודם לתחילתו', path: ['endsOn'] })
  .refine((v) => v.releaseOn >= v.endsOn, {
    message: 'מועד השחרור הצפוי אינו יכול להקדים את סיום התוקף',
    path: ['releaseOn'],
  });
export type RequestInput = z.infer<typeof requestSchema>;
export const companySchema = z.object({
  name: text,
  registration: z.string().regex(/^\d{9}$/, 'ח.פ. חייב לכלול 9 ספרות'),
  groupName: text,
  parentId: z.string().nullable().default(null),
  industry: text,
});
export const beneficiarySchema = z.object({
  name: text,
  kind: z.enum(['private', 'government', 'other']),
  registration: z.string().max(30).default(''),
  address: z.string().max(300).default(''),
});
export const facilitySchema = z
  .object({
    startsOn: day.nullish(),
    startApprovalReason: z.string().max(2000).default(''),
    committeeRequired: z.number().int().min(0).max(1).default(0),
    name: text,
    companyId: text,
    companyIds: z.array(text).min(1),
    limitMinor: amount,
    expiresOn: day,
    minMinor: amount,
    maxMinor: amount,
    maxDays: z.number().int().min(1).max(3650),
    annualRateBps: z.number().int().min(0).max(10000),
    minFeeMinor: z.number().int().min(0),
    documentFeeMinor: z.number().int().min(0),
    minDocumentFeeMinor: z.number().int().min(0).default(0),
    vatBps: z.number().int().min(0).max(10000).optional(),
    allowedTypes: z
      .array(z.enum(Object.keys(guaranteeTypes) as [GuaranteeType, ...GuaranteeType[]]))
      .min(1),
  })
  .refine((v) => v.minMinor <= v.maxMinor && v.maxMinor <= v.limitMinor, {
    message: 'מגבלות הסכום אינן תקינות',
  })
  .refine((v) => !v.startsOn || v.expiresOn >= v.startsOn, { message: 'תוקף המסגרת קודם לתחילתה' });
export const changeSchema = z.object({
  version: z.number().int().positive(),
  action: z.enum([
    'submit',
    'sendBack',
    'reject',
    'approve',
    'payment',
    'issue',
    'cancel',
    'return',
    'expire',
    'claim',
    'settleClaim',
    'reviewCommittee',
    'amend',
    'external',
  ]),
  reason: z.string().trim().min(3, 'נדרש נימוק של לפחות 3 תווים').max(2000),
  reference: z.string().max(200).default(''),
  principalMinor: amount.optional(),
  endsOn: day.optional(),
  releaseOn: day.optional(),
  externalNumber: z.string().max(100).optional(),
  deferPayment: z.boolean().optional(),
});
export type ChangeInput = z.infer<typeof changeSchema>;
export const dayCount = (start: string, end: string) =>
  Math.round((Date.parse(end) - Date.parse(start)) / 86_400_000) + 1;
export const today = () =>
  new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jerusalem',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
export function price(
  principalMinor: number,
  startsOn: string,
  endsOn: string,
  f: Pick<Facility, 'annualRateBps' | 'minFeeMinor' | 'documentFeeMinor' | 'vatBps'> &
    Partial<Facility>,
  type = '',
  manualFee?: Pricing['manualFee'] | null,
): Pricing {
  const days = dayCount(startsOn, endsOn);
  if (
    !Number.isSafeInteger(principalMinor) ||
    principalMinor <= 0 ||
    !Number.isFinite(days) ||
    days <= 0
  )
    throw new Error('נתוני תמחור לא תקינים');
  const basis = f.pricingBasis ?? 360;
  const utilizationTiming = f.utilizationTiming ?? 'after';
  const utilizationBps = f.limitMinor
    ? Math.round(
        (((f.activeMinor ?? 0) +
          (f.reservedMinor ?? 0) +
          (utilizationTiming === 'after' ? principalMinor : 0)) /
          f.limitMinor) *
          10000,
      )
    : 0;
  const { rate, applied } = selectPricingRules(
    f.pricingRules ?? [],
    f.annualRateBps,
    type,
    days,
    utilizationBps,
    (f.activeMinor ?? 0) +
      (f.reservedMinor ?? 0) +
      (utilizationTiming === 'after' ? principalMinor : 0),
  );
  const calculatedMinor = Math.round((((principalMinor * rate) / 10000) * days) / basis);
  const feeMinor = Math.max(calculatedMinor, f.minFeeMinor);
  const uncappedDocumentFeeMinor = Math.max(
    documentFeeFor(principalMinor, f.documentFeeMinor, f.documentFeeTiers),
    f.minDocumentFeeMinor ?? 0,
  );
  const documentFeeMinor =
    f.maxDocumentFeeMinor == null
      ? uncappedDocumentFeeMinor
      : Math.min(uncappedDocumentFeeMinor, f.maxDocumentFeeMinor);
  const vatMinor = Math.round(((feeMinor + documentFeeMinor) * f.vatBps) / 10000);
  const pricing: Pricing = {
    principalMinor,
    days,
    startsOn,
    endsOn,
    annualRateBps: rate,
    basis,
    appliedRules: applied,
    utilizationBps,
    utilizationTiming,
    calculatedMinor,
    minimumApplied: feeMinor > calculatedMinor,
    minFeeMinor: f.minFeeMinor,
    minDocumentFeeMinor: f.minDocumentFeeMinor ?? 0,
    maxDocumentFeeMinor: f.maxDocumentFeeMinor ?? null,
    feeMinor,
    documentFeeMinor,
    vatBps: f.vatBps,
    vatMinor,
    totalMinor: feeMinor + documentFeeMinor + vatMinor,
  };
  return manualFee ? withManualFee(pricing, manualFee) : pricing;
}
export function validateFacility(
  input: RequestInput,
  f: Facility,
  ownReservation = 0,
  options: { existingGuarantee?: boolean } = {},
) {
  return [
    ...(f.claimHold
      ? [{ id: 'claimHold', label: 'המסגרת מוקפאת עקב חילוט פתוח', pass: false }]
      : []),
    {
      id: 'company',
      label: 'חברה מורשית או אושר שיוך חיצוני',
      pass:
        f.companyIds.includes(input.companyId) ||
        (!!input.outsideCompanyAcknowledged && input.ownerId === f.companyId),
    },
    {
      id: 'facility',
      label: 'מסגרת פעילה ובתוקף',
      pass:
        (f.status === 'active' || (options.existingGuarantee === true && f.status === 'runoff')) &&
        f.expiresOn >= today() &&
        (!f.startsOn || f.startsOn <= input.startsOn),
    },
    { id: 'type', label: 'סוג ערבות מותר', pass: f.allowedTypes.includes(input.type) },
    {
      id: 'amount',
      label: 'סכום בגבולות המסגרת',
      pass: input.principalMinor >= f.minMinor && input.principalMinor <= f.maxMinor,
    },
    {
      id: 'duration',
      label: 'תקופה מותרת',
      pass: dayCount(input.startsOn, input.endsOn) <= f.maxDays,
    },
    {
      id: 'capacity',
      label: 'יתרה פנויה מספקת',
      pass: input.principalMinor <= f.availableMinor + ownReservation,
    },
    { id: 'expiry', label: 'תאריך סיום עתידי', pass: input.endsOn >= today() },
    ...(f.committeeRequired
      ? [
          {
            id: 'committee',
            label: 'אישור ועדה בתוקף',
            pass:
              !!f.committee &&
              f.committee.approvedOn <= today() &&
              f.committee.expiresOn >= today(),
          },
          {
            id: 'committeeLimit',
            label: 'ניצול מחויב בגבולות אישור הוועדה',
            pass:
              !!f.committee &&
              f.activeMinor + f.reservedMinor - ownReservation + input.principalMinor <=
                f.committee.limitMinor,
          },
        ]
      : []),
  ];
}
export function indexedAmount(
  principal: number,
  components: { weight: number; base: number; current: number }[],
) {
  if (
    !components.length ||
    Math.abs(components.reduce((s, c) => s + c.weight, 0) - 100) > 0.00001 ||
    components.some(
      (c) =>
        c.base <= 0 ||
        c.current <= 0 ||
        c.weight < 0 ||
        ![c.base, c.current, c.weight].every(Number.isFinite),
    )
  )
    throw new Error('רכיבי הצמדה לא תקינים');
  return Math.max(
    principal,
    Math.round(
      principal * components.reduce((s, c) => s + ((c.current / c.base) * c.weight) / 100, 0),
    ),
  );
}
export const permissions: Record<string, Role[]> = {
  write: ['operator', 'approver', 'manager', 'admin'],
  approve: ['approver', 'manager', 'admin'],
  sensitive: ['manager', 'admin'],
  audit: ['manager', 'admin'],
  export: ['manager', 'admin'],
  documents: ['operator', 'approver', 'manager', 'admin'],
  admin: ['admin'],
};
export const can = (role: Role, permission: string) =>
  permissions[permission]?.includes(role) ?? false;
// Administrators may perform every role's actions, including reviewing their own records.
export const canReviewRecord = (user: Pick<User, 'id' | 'role'>, authorId: string | undefined) =>
  user.role === 'admin' || user.id !== authorId;
const issuedStatuses: Status[] = ['active', 'expired', 'claimed', 'returned'];
export const isIssuedGuaranteeStatus = (status: Status) => issuedStatuses.includes(status);

export function nextStatus(status: Status, action: ChangeInput['action'], role: Role): Status {
  const transitions: Partial<
    Record<ChangeInput['action'], { from: Status[]; to: Status; permission: string }>
  > = {
    submit: { from: ['draft'], to: 'approval', permission: 'write' },
    sendBack: { from: ['approval'], to: 'draft', permission: 'approve' },
    reject: { from: ['approval'], to: 'cancelled', permission: 'approve' },
    approve: { from: ['approval'], to: 'payment', permission: 'approve' },
    payment: {
      from: ['payment', ...issuedStatuses],
      to: status === 'payment' ? 'ready' : status,
      permission: 'write',
    },
    issue: { from: ['payment', 'ready'], to: 'active', permission: 'write' },
    cancel: {
      from: ['draft', 'approval', 'payment', 'ready'],
      to: 'cancelled',
      permission: 'sensitive',
    },
    return: { from: ['active', 'expired'], to: 'returned', permission: 'sensitive' },
    expire: { from: ['active'], to: 'expired', permission: 'sensitive' },
    claim: { from: ['active', 'expired'], to: 'claimed', permission: 'sensitive' },
    settleClaim: { from: ['claimed'], to: 'returned', permission: 'sensitive' },
  };
  if (action === 'reviewCommittee') {
    if (!['approval', 'payment', 'ready', 'active'].includes(status) || !can(role, 'sensitive'))
      throw new Error('נדרשת הרשאת מנהל עסקי לבדיקת מגבלות ועדה');
    return status;
  }
  if (action === 'amend' || action === 'external') {
    if (status !== 'active' || !can(role, action === 'amend' ? 'sensitive' : 'write'))
      throw new Error('אין הרשאה לפעולה במצב הנוכחי');
    return status;
  }
  const t = transitions[action];
  if (!t || !t.from.includes(status) || !can(role, t.permission))
    throw new Error('אין הרשאה לפעולה במצב הנוכחי');
  return t.to;
}
export function availableActions(
  status: Status,
  role: Role,
  paymentDeferred = false,
): ChangeInput['action'][] {
  return changeSchema.shape.action.options.filter((action) => {
    if (isIssuedGuaranteeStatus(status) && action === 'payment' && !paymentDeferred) return false;
    try {
      nextStatus(status, action, role);
      return true;
    } catch {
      return false;
    }
  });
}
export const actionLabels: Record<ChangeInput['action'], string> = {
  sendBack: 'החזרה ליוצר הבקשה לתיקון',
  reject: 'דחיית הבקשה',
  submit: 'העברה לאישור',
  approve: 'אישור הבקשה',
  payment: 'קליטת תשלום',
  issue: 'רישום הנפקה',
  cancel: 'ביטול הבקשה',
  return: 'החזרה ושחרור מסגרת',
  expire: 'סימון פקיעה',
  claim: 'רישום חילוט',
  settleClaim: 'סגירת חילוט ושחרור מסגרת',
  reviewCommittee: 'אישור עמידה במגבלות ועדה',
  amend: 'שינוי סכום / תקופה',
  external: 'עדכון מספר פרונטר',
};
