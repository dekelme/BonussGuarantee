import { Hono } from 'hono';
import { z } from 'zod';
import {
  calculateSettlement,
  settlementPeriod,
  type AgentSettlement,
} from '../shared/agent-settlements';
import { deny, pageNumber, requirePermission, type AppContext } from './http';
import { eventStatement } from './db';

export const agentSettlements = new Hono<AppContext>();
const localDate = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Jerusalem' });
agentSettlements.get('/agent-settlements', async (c) => {
  const { month, method, agentId } = z
    .object({
      month: z.string().regex(/^20\d{2}-(0[1-9]|1[0-2])$/),
      method: z.enum(['monthly', 'bimonthly', 'quarterAccrued', 'quarterFull']),
      agentId: z.string().max(200).default(''),
    })
    .parse(c.req.query());
  const exporting = c.req.query('export') === 'true';
  if (exporting) requirePermission(c.get('user'), 'export');
  const period = settlementPeriod(month, method);
  const rows = await c.env.DB.prepare(
    `SELECT r.id requestId, g.number, g.issuedAt, t.endsOn contractedEnd, t.principalMinor,
      c.name companyName, a.name agentName, ar.rateBps,
      COALESCE(json_extract(ar.termsJson,'$.settlementBasis'),'collected') basis,
      (SELECT MAX(ra.returnOn) FROM guarantee_amendments ra
         WHERE ra.requestId=r.id AND ra.status='applied' AND ra.kind='earlyReturn') closedOn,
      COALESCE(SUM(e.baseMinor),0) collectedAtEnd,
      COALESCE(SUM(CASE WHEN e.collectedOn<=? THEN e.baseMinor ELSE 0 END),0) collectedBefore
    FROM agent_referrals ar JOIN agents a ON a.id=ar.agentId
    JOIN guarantees g ON g.requestId=ar.requestId JOIN agent_issuance_terms t ON t.requestId=g.requestId
    JOIN requests r ON r.id=g.requestId JOIN companies c ON c.id=r.companyId
    LEFT JOIN agent_commissions e ON e.referralId=ar.id AND e.collectedOn<=?
    WHERE ar.status='approved' AND g.issuedAt < date(?,'+1 day')
    AND CASE COALESCE(json_extract(ar.termsJson,'$.settlementMethod'),'legacy')
      WHEN 'legacy' THEN 'quarterAccrued' ELSE json_extract(ar.termsJson,'$.settlementMethod') END=?
    AND (t.endsOn>=? OR EXISTS(SELECT 1 FROM agent_commissions move
          WHERE move.referralId=ar.id AND move.collectedOn>=? AND move.collectedOn<=?))
    ${agentId ? 'AND ar.agentId=?' : ''}
    GROUP BY ar.id ORDER BY g.issuedAt DESC, ar.id LIMIT 10001`,
  )
    .bind(
      period.previousEnd,
      period.endsOn,
      period.endsOn,
      method,
      period.startsOn,
      period.startsOn,
      period.endsOn,
      ...(agentId ? [agentId] : []),
    )
    .all<{
      requestId: string;
      number: string;
      issuedAt: string;
      contractedEnd: string;
      principalMinor: number;
      companyName: string;
      agentName: string;
      rateBps: number;
      basis: AgentSettlement['basis'];
      closedOn: string | null;
      collectedAtEnd: number;
      collectedBefore: number;
    }>();
  if (rows.results.length > 10000) deny('יש לבחור סוכן כדי לצמצם את חתך ההתחשבנות', 422);
  const report = rows.results.flatMap<AgentSettlement>((r) => {
    const issuedOn = localDate.format(new Date(r.issuedAt));
    if (issuedOn > period.endsOn) return [];
    const input = {
      issuedOn,
      contractedEnd: r.contractedEnd,
      closedOn: r.closedOn,
      rateBps: r.rateBps,
      baseAtEndMinor: r.basis === 'principal' ? r.principalMinor : r.collectedAtEnd,
      baseAtPreviousMinor: r.basis === 'principal' ? r.principalMinor : r.collectedBefore,
    };
    const calculation = calculateSettlement(input, period, method);
    if (
      calculation.periodMinor === 0 &&
      issuedOn < period.startsOn &&
      (method === 'quarterFull' || (r.closedOn ?? r.contractedEnd) < period.startsOn)
    )
      return [];
    return [
      {
        requestId: r.requestId,
        number: r.number,
        companyName: r.companyName,
        agentName: r.agentName,
        basis: r.basis,
        input,
        calculation,
      },
    ];
  });
  const page = pageNumber(c.req.query('page'));
  if (exporting)
    await eventStatement(c.env.DB, {
      entityType: 'export',
      entityId: crypto.randomUUID(),
      actor: c.get('user').id,
      action: 'ייצוא תחשיב סוכנים',
      after: { method, month, agentId, rows: report.length },
      reason: 'ייצוא תחשיב ההתחשבנות לתקופה',
    }).run();
  return c.json({
    items: exporting ? report : report.slice((page - 1) * 50, page * 50),
    period,
    total: report.length,
    periodMinor: report.reduce((sum, row) => sum + row.calculation.periodMinor, 0),
  });
});
