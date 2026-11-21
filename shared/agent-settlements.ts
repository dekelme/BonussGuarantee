import { commissionAmount } from './money';
import type { SettlementMethod } from './agents';

const monthCount: Record<SettlementMethod, number> = {
  monthly: 1,
  bimonthly: 2,
  quarterAccrued: 3,
  quarterFull: 3,
};
const isoDay = (date: Date) => date.toISOString().slice(0, 10);
const asDate = (day: string) => new Date(day + 'T00:00:00Z');
const dayMillis = 86400000;
export function settlementPeriod(month: string, method: SettlementMethod) {
  const selected = asDate(month + '-01');
  const length = monthCount[method];
  const monthIndex = Math.floor(selected.getUTCMonth() / length) * length;
  const year = selected.getUTCFullYear();
  return {
    startsOn: isoDay(new Date(Date.UTC(year, monthIndex, 1))),
    endsOn: isoDay(new Date(Date.UTC(year, monthIndex + length, 0))),
    previousEnd: isoDay(new Date(Date.UTC(year, monthIndex, 0))),
  };
}

/** Each complete calendar month counts equally. A partial month uses its actual days. */
export function calendarMonths(from: string, to: string) {
  const end = asDate(to).getTime() + dayMillis;
  const cursor = asDate(from);
  let total = 0;
  while (cursor.getTime() < end) {
    const monthStart = Date.UTC(cursor.getUTCFullYear(), cursor.getUTCMonth(), 1);
    const nextMonth = Date.UTC(cursor.getUTCFullYear(), cursor.getUTCMonth() + 1, 1);
    total += (Math.min(nextMonth, end) - cursor.getTime()) / (nextMonth - monthStart);
    cursor.setTime(nextMonth);
  }
  return total;
}

export interface SettlementInput {
  issuedOn: string;
  contractedEnd: string;
  closedOn: string | null;
  rateBps: number;
  baseAtEndMinor: number;
  baseAtPreviousMinor: number;
}
export function calculateSettlement(
  input: SettlementInput,
  period: ReturnType<typeof settlementPeriod>,
  method: SettlementMethod,
) {
  const { issuedOn, contractedEnd, closedOn, rateBps, baseAtEndMinor, baseAtPreviousMinor } = input;
  const fullMinor = commissionAmount(baseAtEndMinor, rateBps);
  const previousFull = commissionAmount(baseAtPreviousMinor, rateBps);
  const termMonths = Math.max(calendarMonths(issuedOn, contractedEnd), 1 / 31);
  const elapsed = (cutoff: string) =>
    calendarMonths(issuedOn, [cutoff, contractedEnd, closedOn ?? contractedEnd].sort()[0]);
  const monthsAtEnd = elapsed(period.endsOn);
  const monthsAtPrevious = elapsed(period.previousEnd);
  const beforeMinor =
    issuedOn > period.previousEnd
      ? 0
      : method === 'quarterFull'
        ? previousFull
        : Math.round((previousFull * monthsAtPrevious) / termMonths);
  const toDateMinor =
    issuedOn > period.endsOn
      ? 0
      : method === 'quarterFull'
        ? fullMinor
        : Math.round((fullMinor * monthsAtEnd) / termMonths);
  return {
    fullMinor,
    termMonths,
    monthsAtEnd,
    monthsAtPrevious,
    beforeMinor,
    toDateMinor,
    periodMinor: toDateMinor - beforeMinor,
  };
}

export interface AgentSettlement {
  requestId: string;
  number: string;
  companyName: string;
  agentName: string;
  basis: 'collected' | 'principal';
  calculation: ReturnType<typeof calculateSettlement>;
  input: SettlementInput;
}
