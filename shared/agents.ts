import { z } from 'zod';
import { safeUrl } from './domain';

const text = z.string().trim().min(1).max(200);
const rate = z.number().int().min(0).max(10000);
export const settlementMethods = {
  monthly: 'התחשבנות חודשית מצטברת',
  bimonthly: 'התחשבנות דו חודשית מצטברת',
  quarterAccrued: 'התחשבנות רבעונית מצטברת',
  quarterFull: 'התחשבנות רבעונית',
} as const;
export type SettlementMethod = keyof typeof settlementMethods;
export const agentSchema = z
  .object({
    name: text,
    registration: text,
    email: z.union([z.email(), z.literal('')]),
    phone: z.string().trim().max(50),
    agreementUrl: safeUrl,
    startsOn: z.iso.date(),
    endsOn: z.union([z.iso.date(), z.literal('')]),
    initialRateBps: rate,
    renewalRateBps: rate,
    renewalMonths: z.number().int().min(0).max(120),
    notes: z.string().max(4000),
    active: z.boolean(),
    settlementMethod: z
      .enum(['legacy', 'monthly', 'bimonthly', 'quarterAccrued', 'quarterFull'])
      .default('legacy'),
    settlementBasis: z.enum(['collected', 'principal']).default('collected'),
  })
  .refine((x) => !x.endsOn || x.endsOn >= x.startsOn, { message: 'סיום ההסכם קודם לתחילתו' });
export type Agent = Omit<z.infer<typeof agentSchema>, 'active'> & {
  id: string;
  version: number;
  active: boolean | number;
};
export type AgentTerms = Pick<
  Agent,
  | 'name'
  | 'registration'
  | 'agreementUrl'
  | 'initialRateBps'
  | 'renewalRateBps'
  | 'renewalMonths'
  | 'version'
> &
  Partial<Pick<Agent, 'settlementMethod' | 'settlementBasis'>>;
export type Referral = {
  id: string;
  requestId: string;
  agentId: string;
  kind: 'initial' | 'renewal';
  originalReferralId: string | null;
  referredOn: string;
  terms: AgentTerms;
  rateBps: number;
  renewalUntil: string | null;
  consentReference: string;
  recognitionReference: string;
  status: 'pending' | 'approved' | 'rejected';
  createdBy: string;
  approvedBy: string | null;
  version: number;
  agentName: string;
  number: string | null;
  companyName: string;
  beneficiaryName: string;
};
export type CommissionEntry = {
  id: string;
  referralId: string;
  collectedOn: string;
  reference: string;
  kind: 'collection' | 'refund';
  originalEntryId: string | null;
  baseMinor: number;
  rateBps: number;
  commissionMinor: number;
  vatBps: number;
  vatMinor: number;
  totalMinor: number;
  dueOn: string;
  reason: string;
  createdBy: string;
  agentName: string;
  requestId: string;
  number: string | null;
  companyName: string;
  principalMinor: number;
  issuedAt: string | null;
  paidAt: string | null;
  paymentReference: string | null;
};
export { commissionAmount } from './money';
export const commissionQuarterFields = ['collected', 'due'] as const;
export type CommissionQuarterField = (typeof commissionQuarterFields)[number];
export function quarterDueOn(day: string) {
  const d = new Date(day + 'T00:00:00Z');
  const quarterEnd = new Date(
    Date.UTC(d.getUTCFullYear(), (Math.floor(d.getUTCMonth() / 3) + 1) * 3, 0),
  );
  quarterEnd.setUTCDate(quarterEnd.getUTCDate() + 30);
  return quarterEnd.toISOString().slice(0, 10);
}
export function addMonths(day: string, months: number) {
  const d = new Date(day + 'T00:00:00Z');
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + months + 1, 0));
  return new Date(
    Date.UTC(
      last.getUTCFullYear(),
      last.getUTCMonth(),
      Math.min(d.getUTCDate(), last.getUTCDate()),
    ),
  )
    .toISOString()
    .slice(0, 10);
}
