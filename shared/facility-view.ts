import { z } from 'zod';
import type { Facility } from './domain';
import { facilityStatusFilterSchema } from './facility-status';

export const facilityViewSchema = z
  .object({
    search: z.string().max(200).default(''),
    status: facilityStatusFilterSchema.default(''),
    risk: z.enum(['', 'normal', 'warning', 'danger']).default(''),
    sort: z.enum(['name', 'available', 'actual', 'committed', 'expiry']).default('name'),
    direction: z.enum(['asc', 'desc']).default('asc'),
    warning: z.coerce.number().min(1).max(100).default(85),
    danger: z.coerce.number().min(1).max(100).default(95),
  })
  .refine((x) => x.danger >= x.warning, {
    message: 'סף ניצול קריטי חייב להיות גדול או שווה לסף האזהרה',
  });
export type FacilityView = z.infer<typeof facilityViewSchema>;
export const actualUtilization = (f: Facility) => f.activeMinor / f.limitMinor;
export const committedUtilization = (f: Facility) =>
  (f.activeMinor + f.reservedMinor) / f.limitMinor;
export function utilizationLevel(f: Facility, warning: number, danger: number) {
  const ratio = committedUtilization(f) * 100;
  return ratio >= danger ? 'danger' : ratio >= warning ? 'warning' : 'normal';
}
