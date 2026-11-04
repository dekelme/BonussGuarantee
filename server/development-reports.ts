import { Hono } from 'hono';
import type { AppContext } from './http';
import { deny, requirePermission } from './http';
import { eventStatement, versionedStatements } from './db';
import { today } from '../shared/domain';
import {
  isSelectableCreditClass,
  creditConversionMissingReason,
  creditConversion,
  type CreditRow,
} from '../shared/credit-conversion';
import { z } from 'zod';
export const developmentReports = new Hono<AppContext>();
developmentReports.get('/analytics/fronters', async (c) => {
  const groups = await c.env.DB.prepare(
    `SELECT COALESCE(f.id,'bonuss') id, COALESCE(f.name,'בונוס') name, COUNT(*) value FROM guarantees g JOIN requests r ON r.id=g.requestId LEFT JOIN fronters f ON f.id=r.fronterId GROUP BY r.fronterId ORDER BY value DESC,id`,
  ).all<{ id: string; name: string; value: number }>();
  return c.json(groups.results);
});
developmentReports.get('/analytics/beneficiaries', async (c) => {
  const groups = await c.env.DB.prepare(
    `SELECT b.id,b.name,SUM(r.indexedMinor) value FROM requests r JOIN beneficiaries b ON b.id=r.beneficiaryId WHERE r.status IN ('active','expired','claimed') AND r.releasedAt IS NULL GROUP BY b.id ORDER BY value DESC,b.id`,
  ).all<{ id: string; name: string; value: number }>();
  const top = groups.results.slice(0, 5),
    rest = groups.results.slice(5).reduce((n, r) => n + r.value, 0);
  return c.json(rest ? [...top, { id: 'other', name: 'יתר המוטבים', value: rest }] : top);
});
developmentReports.get('/reports/credit-conversion', async (c) => {
  if (c.req.query('export') === 'true') requirePermission(c.get('user'), 'export');
  const data = await c.env.DB.prepare(
    `SELECT r.id,COALESCE(g.number,r.id) name,'guarantee' kind,c.name companyName,r.indexedMinor exposureMinor,r.creditClass,r.ccfInsuredMinor insuredMinor,r.version FROM requests r JOIN companies c ON c.id=r.companyId LEFT JOIN guarantees g ON g.requestId=r.id WHERE r.status IN ('active','expired','claimed') AND r.releasedAt IS NULL
    UNION ALL SELECT f.id,f.name,'facility',c.name,MAX(0,f.limitMinor-f.activeMinor),f.creditClass,0,f.version FROM facility_balances f JOIN companies c ON c.id=f.companyId WHERE f.kind='credit' AND f.status='active' AND f.expiresOn>=? AND (f.startsOn IS NULL OR f.startsOn<=?) AND f.limitMinor>f.activeMinor`,
  )
    .bind(today(), today())
    .all<Omit<CreditRow, 'convertedMinor'>>();
  const rows = data.results.map((r) => ({
    ...r,
    missingReason:
      r.insuredMinor > r.exposureMinor
        ? 'סכום הכיסוי עולה על החשיפה'
        : creditConversionMissingReason(r.creditClass, r.insuredMinor),
    convertedMinor:
      r.insuredMinor > r.exposureMinor
        ? null
        : creditConversion(r.exposureMinor, r.creditClass, r.insuredMinor),
  }));
  const report = {
    calculationStatus: 'partial' as const,
    capitalRequirementMinor: null,
    asOf: today(),
    rows,
    exposureMinor: rows.reduce((n, r) => n + r.exposureMinor, 0),
    convertedMinor: rows.reduce((n, r) => n + (r.convertedMinor ?? 0), 0),
    unclassifiedMinor: rows
      .filter((r) => r.convertedMinor === null)
      .reduce((n, r) => n + r.exposureMinor, 0),
    unclassifiedCount: rows.filter((r) => r.convertedMinor === null).length,
  };
  if (c.req.query('export') === 'true')
    await eventStatement(c.env.DB, {
      entityType: 'export',
      entityId: crypto.randomUUID(),
      actor: c.get('user').id,
      action: 'ייצוא דוח המרה לאשראי',
      after: { asOf: report.asOf, count: rows.length, unclassifiedCount: report.unclassifiedCount },
      reason: 'ייצוא Excel',
    }).run();
  return c.json(report);
});
developmentReports.post('/credit-conversion/:kind/:id', async (c) => {
  requirePermission(c.get('user'), 'sensitive');
  const kind = z.enum(['guarantee', 'facility']).parse(c.req.param('kind')),
    id = c.req.param('id');
  const table = kind === 'guarantee' ? 'requests' : 'facilities';
  const x = z
    .object({
      version: z.number().int().positive(),
      creditClass: z.string().refine(isSelectableCreditClass),
      insuredMinor: z.number().int().nonnegative().default(0),
      reason: z.string().trim().min(3).max(2000),
    })
    .parse(await c.req.json());
  const before = await c.env.DB.prepare(`SELECT * FROM ${table} WHERE id=?`).bind(id).first<{
    creditClass: string;
    ccfInsuredMinor?: number;
    indexedMinor?: number;
    version: number;
  }>();
  if (!before) deny('הרשומה לא נמצאה', 404);
  if ((kind === 'facility' && x.insuredMinor !== 0) || x.insuredMinor > (before.indexedMinor ?? 0))
    deny('סכום ביטוח חייב להיות בתחום חשיפת הערבות', 422);
  await c.env.DB.batch(
    versionedStatements(c.env.DB, table, id, x.version, [
      c.env.DB.prepare(
        kind === 'guarantee'
          ? 'UPDATE requests SET creditClass=?,ccfInsuredMinor=?,version=version+1 WHERE id=?'
          : 'UPDATE facilities SET creditClass=?,version=version+1 WHERE id=?',
      ).bind(x.creditClass, ...(kind === 'guarantee' ? [x.insuredMinor] : []), id),
      eventStatement(c.env.DB, {
        entityType: kind,
        entityId: id,
        actor: c.get('user').id,
        action: 'סיווג מקדם המרה לאשראי',
        before: { creditClass: before.creditClass, insuredMinor: before.ccfInsuredMinor ?? 0 },
        after: x,
        reason: x.reason,
      }),
    ]),
  );
  return c.json({ ok: true });
});
