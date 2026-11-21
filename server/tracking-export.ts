import { Hono } from 'hono';
import { today, guaranteeTypes, type Guarantee } from '../shared/domain';
import { documentDataSchema } from '../shared/document-workflow';
import { creditClasses, type CreditClass } from '../shared/credit-conversion';
import { guaranteeSelect, mapGuarantee, eventStatement } from './db';
import { guaranteeFilters } from './search';
import { requirePermission, type AppContext } from './http';
export const trackingExport = new Hono<AppContext>();
trackingExport.get('/tracking-export', async (c) => {
  const u = c.get('user');
  requirePermission(u, 'export');
  const { where, bindings } = guaranteeFilters(c.req.query());
  const asOf = today();
  const rows = await c.env.DB.prepare(
    `
    WITH in_force AS (SELECT r.* FROM requests r JOIN guarantees g ON g.requestId=r.id WHERE r.releasedAt IS NULL AND r.startsOn<=? AND r.endsOn>=? AND r.status IN ('active','expired','claimed'))
    SELECT q.*,
    owner.registration ownerRegistration,fr.name fronterName,fr.annualRateBps fronterRateBps,p.dataJson,u.name approverName,
    f.limitMinor frameLimit,f.limitMinor-f.activeMinor-f.reservedMinor frameAvailable,
    COALESCE((SELECT SUM(principalMinor) FROM in_force r2 JOIN facilities f2 ON f2.id=r2.facilityId WHERE COALESCE(r2.ownerId,f2.companyId)=COALESCE(q.ownerId,f.companyId)),0) companyInForce,
    COALESCE((SELECT SUM(principalMinor) FROM in_force),0) portfolioInForce,
    EXISTS(SELECT 1 FROM in_force i WHERE i.id=q.id) inForce,
    (SELECT SUM(a.commissionMinor) FROM agent_commissions a JOIN agent_referrals ar ON ar.id=a.referralId WHERE ar.requestId=q.id) brokerMinor,
    (SELECT json_group_array(json_object('name',s.name,'period',v.period,'value',v.value)) FROM index_components ic JOIN index_values v ON v.id=ic.baseValueId JOIN index_series s ON s.code=v.seriesCode WHERE ic.requestId=q.id) bases
    FROM (${guaranteeSelect + where}) q JOIN facility_balances f ON f.id=q.facilityId JOIN companies owner ON owner.id=COALESCE(q.ownerId,f.companyId)
    LEFT JOIN fronters fr ON fr.id=q.fronterId LEFT JOIN document_profiles p ON p.requestId=q.id LEFT JOIN users u ON u.id=q.approvedBy
    ORDER BY q.createdAt,q.id`,
  )
    .bind(asOf, asOf, ...bindings)
    .all<
      Parameters<typeof mapGuarantee>[0] & {
        ownerRegistration: string;
        fronterName: string | null;
        fronterRateBps: number | null;
        dataJson: string | null;
        approverName: string | null;
        frameLimit: number;
        frameAvailable: number;
        companyInForce: number;
        portfolioInForce: number;
        inForce: number;
        brokerMinor: number | null;
        bases: string;
      }
    >();
  const output = rows.results.map((row, i) => {
    const g = mapGuarantee(row),
      p = documentDataSchema.parse(row.dataJson ? JSON.parse(row.dataJson) : {});
    const bases = JSON.parse(row.bases) as { name: string; period: string; value: number }[];
    return [
      i + 1,
      p.legacyNumber || null,
      g.externalNumber || g.number || null,
      g.ownerName,
      row.ownerRegistration,
      g.fronterId ? row.fronterName : 'בונוס',
      guaranteeTypes[g.type],
      creditClasses[g.creditClass as CreditClass]?.name ?? null,
      g.industrySector === 'אחר' ? g.industryOther : g.industrySector || null,
      bases.length ? 'צמוד' : 'לא צמוד',
      bases.length
        ? bases.map((b) => b.name + ' · ' + b.period + ' · ' + b.value).join('; ')
        : null,
      g.startsOn,
      g.endsOn,
      p.extensionDeadline,
      row.inForce ? 'בתוקף' : 'לא בתוקף',
      g.principalMinor / 100,
      row.companyInForce / 100,
      g.facilityKind === 'standalone' ? 'לא' : 'כן',
      g.facilityKind === 'standalone' ? null : row.frameLimit / 100,
      g.facilityKind === 'standalone' ? null : row.frameAvailable / 100,
      g.beneficiaryName,
      p.collateralAddress || null,
      row.inForce && row.portfolioInForce ? g.principalMinor / row.portfolioInForce : 0,
      p.underwriterName || row.approverName,
      g.notes,
      g.pricing.annualRateBps / 10000,
      g.fronterId ? (p.fronterCostBps ?? row.fronterRateBps ?? 0) / 10000 : 0,
      row.brokerMinor === null ? null : row.brokerMinor / 100,
      p.realizationBps === null ? null : p.realizationBps / 10000,
      p.collateralValueMinor === null ? null : p.collateralValueMinor / 100,
      p.insuranceFlag,
    ];
  });
  await eventStatement(c.env.DB, {
    entityType: 'export',
    entityId: 'tracking',
    actor: u.id,
    action: 'ייצוא גיליון מעקב תואם',
    after: { filters: c.req.query(), count: output.length, asOf },
    reason: '31 עמודות לפי תבנית המעקב; נתונים חסרים נשארים ריקים',
  }).run();
  return c.json({ rows: output, asOf });
});
