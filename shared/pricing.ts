import { z } from 'zod';

export const discountBpsSchema = z.number().int().min(0).max(10000);
export interface ExtensionDiscountRates {
  guaranteeBps: number;
  documentBps: number;
}
export interface ExtensionDiscount extends ExtensionDiscountRates {
  guaranteeBaseMinor: number;
  documentBaseMinor: number;
  guaranteeDiscountMinor: number;
  documentDiscountMinor: number;
}

export const pricingRuleSchema = z
  .object({
    id: z.string().min(1).max(100),
    name: z.string().min(1).max(200),
    priority: z.number().int().min(0).max(1000),
    mode: z.enum(['replace', 'add']),
    type: z.string().max(30),
    minDays: z.number().int().min(1),
    maxDays: z.number().int().max(3650),
    minUtilizationBps: z.number().int().min(0),
    maxUtilizationBps: z.number().int().max(10000),
    annualRateBps: z.number().int().min(0).max(10000),
    minUtilizationMinor: z.number().int().nonnegative().optional(),
    maxUtilizationMinor: z.number().int().nonnegative().nullable().optional(),
  })
  .refine((x) => x.minDays <= x.maxDays && x.minUtilizationBps <= x.maxUtilizationBps, {
    message: 'טווח כלל התמחור אינו תקין',
  })
  .refine(
    (x) => x.maxUtilizationMinor == null || (x.minUtilizationMinor ?? 0) <= x.maxUtilizationMinor,
    {
      message: 'טווח ניצול כספי אינו תקין',
    },
  );
export type PricingRule = z.infer<typeof pricingRuleSchema>;
export function selectPricingRules(
  rules: PricingRule[],
  baseRate: number,
  type: string,
  days: number,
  utilizationBps: number,
  utilizationMinor = 0,
) {
  const matched = rules
    .filter(
      (r) =>
        (!r.type || r.type === type) &&
        days >= r.minDays &&
        days <= r.maxDays &&
        utilizationBps >= r.minUtilizationBps &&
        utilizationBps <= r.maxUtilizationBps &&
        utilizationMinor >= (r.minUtilizationMinor ?? 0) &&
        (r.maxUtilizationMinor == null || utilizationMinor <= r.maxUtilizationMinor),
    )
    .sort((a, b) => a.priority - b.priority || a.id.localeCompare(b.id));
  const replacement = matched.find((r) => r.mode === 'replace');
  const applied = [
    ...(replacement ? [replacement] : []),
    ...matched.filter((r) => r.mode === 'add'),
  ];
  return {
    rate:
      (replacement?.annualRateBps ?? baseRate) +
      applied.filter((r) => r.mode === 'add').reduce((s, r) => s + r.annualRateBps, 0),
    applied,
  };
}
