import type { Portfolio } from './domain';

export type RunoffMode = 'principal' | 'exposure';
export const runoffLabels: Record<RunoffMode, string> = {
  principal: 'קרן צפויה ללא הנפקות והארכות',
  exposure: 'חשיפה משוערכת צפויה ללא הנפקות והארכות',
};
/** A shared axis preserves visible differences even when indexation is proportional. */
export function runoffScale(data: Portfolio['runoff']) {
  return {
    max: Math.max(0, ...data.flatMap((d) => [d.principal, d.exposure])),
    identical: data.length > 0 && data.every((d) => d.principal === d.exposure),
  };
}
export function runoffPoints(data: Portfolio['runoff'], mode: RunoffMode) {
  const scale = Math.max(runoffScale(data).max, 1);
  return data.map((point, index) => ({ x: 50 + index * 68, y: 125 - (point[mode] / scale) * 95 }));
}
