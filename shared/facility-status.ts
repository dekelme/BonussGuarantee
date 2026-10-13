import { z } from 'zod';
import { today, type Facility } from './domain';

export const facilityStatuses = {
  draft: 'טיוטה',
  active: 'פעילה',
  renewal: 'בחידוש',
  runoff: 'Run-Off — סגורה להנפקות חדשות',
  expired: 'פקעה',
  cancelled: 'בוטלה',
} as const;
export const facilityStatusSchema = z.enum([
  'draft',
  'active',
  'renewal',
  'runoff',
  'expired',
  'cancelled',
]);
export const facilityStatusFilterSchema = z.enum(['', ...facilityStatusSchema.options]);
export function effectiveFacilityStatus(f: Pick<Facility, 'status' | 'expiresOn'>) {
  return ['active', 'renewal', 'runoff'].includes(f.status) && f.expiresOn < today()
    ? 'expired'
    : (f.status as keyof typeof facilityStatuses);
}
