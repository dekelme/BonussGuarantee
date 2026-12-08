import type { Database } from './runtime-env';
import type { Alert, Portfolio, Guarantee, Facility, GuaranteeType } from '../shared/domain';
import { dayCount, today } from '../shared/domain';
import { guaranteeSelect, mapGuarantee, getFacilities } from './db';
import { releaseEligibleOn } from '../shared/release';
import { issuanceAlerts } from './issuance';
import { amendmentStatuses, type AmendmentStatus } from '../shared/amendments';

export function summarize(
  guarantees: Guarantee[],
  facilities: Facility[],
  asOf = today(),
): Portfolio {
  const live = guarantees.filter(
    (g) => ['active', 'expired', 'claimed'].includes(g.status) && !g.releasedAt,
  );
  const pending = guarantees.filter((g) =>
    ['draft', 'approval', 'payment', 'ready'].includes(g.status),
  );
  const sum = (items: Guarantee[], key: 'principalMinor' | 'indexedMinor') =>
    items.reduce((s, g) => s + g[key], 0);
  const activeMinor = sum(live, 'principalMinor');
  const activeFacilities = facilities.filter(
    (f) =>
      f.kind !== 'standalone' &&
      f.status === 'active' &&
      f.expiresOn >= asOf &&
      (!f.startsOn || f.startsOn <= asOf),
  );
  const totalFacilitiesMinor = activeFacilities.reduce((s, f) => s + f.limitMinor, 0);
  const reservedMinor = sum(
    pending.filter((g) => g.status !== 'draft'),
    'principalMinor',
  );
  const alerts: Alert[] = [];
  for (const g of guarantees) {
    const id = g.number ?? g.id.slice(0, 8);
    const eligibleOn = releaseEligibleOn(g);
    if (
      g.alertOn &&
      g.alertOn <= asOf &&
      !g.releasedAt &&
      !['returned', 'cancelled'].includes(g.status)
    )
      alerts.push({
        id: `custom:${g.id}:${g.alertOn}`,
        entityId: g.id,
        title: `${id} · מועד התראה ייעודי`,
        detail: g.companyName,
        severity: 'warning',
        dueOn: g.alertOn,
        owner: 'תפעול ערבויות',
      });
    if (
      ['active', 'expired', 'claimed'].includes(g.status) &&
      !g.releasedAt &&
      dayCount(asOf, g.endsOn) <= 31
    )
      alerts.push({
        id: `expiry:${g.id}:${g.endsOn}`,
        entityId: g.id,
        title: `${id} · תוקף הערבות`,
        detail: `${g.companyName} · נדרשת בדיקת הארכה או שחרור`,
        severity: g.endsOn < asOf ? 'danger' : 'warning',
        dueOn: g.endsOn,
        owner: 'תפעול ערבויות',
      });
    if (
      ['active', 'expired', 'claimed'].includes(g.status) &&
      !g.releasedAt &&
      dayCount(asOf, eligibleOn) <= 31
    )
      alerts.push({
        id: `release:${g.id}:${eligibleOn}`,
        entityId: g.id,
        title: `${id} · שחרור קפסיטי צפוי`,
        detail: `${g.companyName} · שחרור אוטומטי ללא חילוט; חילוט פתוח דורש אישור מנהל`,
        severity: eligibleOn < asOf ? 'danger' : 'warning',
        dueOn: eligibleOn,
        owner: 'מנהל עסקי',
      });
    if (g.status === 'payment')
      alerts.push({
        id: `payment:${g.id}:${g.version}`,
        entityId: g.id,
        title: 'ממתינה לקליטת תשלום',
        detail: `${g.companyName} · ${id}`,
        severity: 'info',
        dueOn: asOf,
        owner: 'תפעול ערבויות',
      });
    if (g.status === 'approval')
      alerts.push({
        id: `approval:${g.id}:${g.version}`,
        entityId: g.id,
        title: 'בקשה ממתינה לאישור',
        detail: g.companyName,
        severity: 'info',
        dueOn: asOf,
        owner: 'מאשר עסקי',
      });
  }
  for (const f of facilities) {
    if (f.kind === 'standalone') continue;
    if (f.status === 'draft' && f.startsOn && f.startsOn < asOf)
      alerts.push({
        id: `facility-start:${f.id}:${f.version}`,
        entityId: f.id,
        title: 'מסגרת בדיעבד ממתינה לאישור מנהל',
        detail: f.name,
        severity: 'warning',
        dueOn: asOf,
        owner: 'מנהל עסקי',
      });
    if (!['active', 'renewal'].includes(f.status)) continue;
    if ((f.activeMinor + f.reservedMinor) / f.limitMinor >= 0.85)
      alerts.push({
        id: `capacity:${f.id}:${f.version}`,
        entityId: f.id,
        title: 'ניצול מסגרת גבוה',
        detail: f.name,
        severity: 'warning',
        dueOn: asOf,
        owner: 'מנהל מסגרות',
      });
    if (dayCount(asOf, f.expiresOn) <= 31)
      alerts.push({
        id: `facility:${f.id}:${f.expiresOn}`,
        entityId: f.id,
        title: 'מסגרת מתקרבת לסיום',
        detail: f.name,
        severity: 'warning',
        dueOn: f.expiresOn,
        owner: 'מנהל מסגרות',
      });
  }
  const typeAmounts = new Map<GuaranteeType, number>();
  live.forEach((g) => typeAmounts.set(g.type, (typeAmounts.get(g.type) ?? 0) + g.principalMinor));
  const base = new Date(asOf + 'T00:00:00Z');
  const runoff = Array.from({ length: 8 }, (_, i) => {
    const d = new Date(
      Date.UTC(base.getUTCFullYear(), Math.floor(base.getUTCMonth() / 3) * 3 + (i + 1) * 3, 0),
    );
    const end = d.toISOString().slice(0, 10);
    const remaining = live.filter((g) => releaseEligibleOn(g) > end);
    return {
      label: `Q${Math.floor(d.getUTCMonth() / 3) + 1} ${d.getUTCFullYear()}`,
      principal: sum(remaining, 'principalMinor'),
      exposure: sum(remaining, 'indexedMinor'),
    };
  });
  return {
    activeFacilityCount: activeFacilities.length,
    totalFacilitiesMinor,
    activeMinor,
    reservedMinor,
    availableMinor: activeFacilities.reduce((s, f) => s + f.availableMinor, 0),
    exposureMinor: sum(live, 'indexedMinor'),
    activeCount: live.filter((g) => g.status === 'active').length,
    pipelineCount: pending.length,
    durationYears: activeMinor
      ? live.reduce(
          (s, g) =>
            s + (g.principalMinor * Math.max(0, dayCount(asOf, releaseEligibleOn(g)) - 1)) / 365,
          0,
        ) / activeMinor
      : 0,
    asOf,
    byType: [...typeAmounts].map(([type, amount]) => ({ type, amount })),
    runoff,
    recent: guarantees.slice(0, 6),
    alerts: alerts.sort((a, b) => a.dueOn.localeCompare(b.dueOn)),
  };
}
export async function portfolio(db: Database) {
  const [rows, facilities, resolutions] = await Promise.all([
    db
      .prepare(guaranteeSelect + ' ORDER BY r.createdAt DESC')
      .all<Parameters<typeof mapGuarantee>[0]>(),
    getFacilities(db),
    db.prepare('SELECT id FROM alert_resolutions').all<{ id: string }>(),
  ]);
  const result = summarize(rows.results.map(mapGuarantee), facilities);
  for (const g of rows.results.filter((row) => row.paymentDeferred))
    result.alerts.push({
      id: `pending-payment:${g.id}`,
      entityId: g.id,
      title: 'ערבות הונפקה וטרם תועד תשלום',
      detail: g.companyName,
      severity: 'warning',
      dueOn: g.issuedAt?.slice(0, 10) ?? result.asOf,
      owner: 'תפעול ערבויות',
    });
  const [collateral, approvals, syncs, valuations, issuance, amendments] = await Promise.all([
    db
      .prepare(
        "SELECT c.id,c.facilityId,c.description,c.expiresOn FROM facility_collateral c WHERE c.active=1 AND c.expiresOn<=date('now','+30 days')",
      )
      .all<{ id: string; facilityId: string; description: string; expiresOn: string }>(),
    db
      .prepare(
        "SELECT a.* FROM facility_approvals a WHERE a.expiresOn<=date('now','+30 days') AND NOT EXISTS(SELECT 1 FROM facility_approvals newer WHERE newer.facilityId=a.facilityId AND newer.createdAt>a.createdAt)",
      )
      .all<{ id: string; facilityId: string; approver: string; expiresOn: string }>(),
    db
      .prepare(
        "SELECT s.* FROM sync_runs s WHERE s.status='failed' AND NOT EXISTS(SELECT 1 FROM sync_runs newer WHERE newer.seriesCode=s.seriesCode AND newer.createdAt>s.createdAt)",
      )
      .all<{ id: string; seriesCode: string; createdAt: string }>(),
    db
      .prepare('SELECT * FROM valuation_failures WHERE resolvedAt IS NULL')
      .all<{ requestId: string; message: string; occurredAt: string }>(),
    issuanceAlerts(db, result.asOf),
    db
      .prepare(
        "SELECT a.id,a.requestId,a.version,a.kind,a.status,COALESCE(v.reservedMinor,0) reservedMinor FROM guarantee_amendments a LEFT JOIN amendment_reservations v ON v.id=a.id WHERE a.status IN ('draft','approval','payment','ready')",
      )
      .all<{
        id: string;
        requestId: string;
        version: number;
        kind: string;
        status: AmendmentStatus;
        reservedMinor: number;
      }>(),
  ]);
  result.reservedMinor += amendments.results.reduce((sum, a) => sum + a.reservedMinor, 0);
  for (const a of amendments.results)
    result.alerts.push({
      id: `amendment:${a.id}:${a.version}`,
      entityId: a.requestId,
      title:
        (a.kind === 'amend' ? 'בקשת שינוי ערבות' : 'החזרה מוקדמת') +
        ' · ' +
        amendmentStatuses[a.status],
      detail: 'להמשך טיפול: לשונית שינויים והחזרה מוקדמת בכרטיס הערבות',
      severity: 'info',
      dueOn: result.asOf,
      owner: a.status === 'approval' ? 'מנהל עסקי' : 'תפעול ערבויות',
    });
  const returned = await db
    .prepare(
      `SELECT r.id,r.version,u.name owner,e.reason FROM requests r JOIN users u ON u.id=r.createdBy JOIN events e ON e.entityId=r.id AND e.action='החזרה ליוצר הבקשה לתיקון' WHERE r.status='draft' AND e.rowid=(SELECT MAX(newer.rowid) FROM events newer WHERE newer.entityId=r.id AND newer.action='החזרה ליוצר הבקשה לתיקון')`,
    )
    .all<{ id: string; version: number; owner: string; reason: string }>();
  for (const item of returned.results)
    result.alerts.push({
      id: `returned-for-edit:${item.id}:${item.version}`,
      entityId: item.id,
      title: 'בקשה הוחזרה לתיקון',
      detail: item.reason,
      severity: 'warning',
      dueOn: result.asOf,
      owner: item.owner,
    });
  result.alerts.push(...issuance);
  const expiredEligibility = await db
    .prepare(
      'SELECT e.facilityId,e.endsOn,a.name FROM facility_agent_eligibility e JOIN agents a ON a.id=e.agentId WHERE e.endsOn<?',
    )
    .bind(result.asOf)
    .all<{ facilityId: string; endsOn: string; name: string }>();
  for (const e of expiredEligibility.results)
    result.alerts.push({
      id: `agent-eligibility:${e.facilityId}:${e.endsOn}`,
      entityId: e.facilityId,
      title: 'תקופת זכאות סוכן הסתיימה',
      detail: e.name,
      dueOn: e.endsOn,
      severity: 'warning',
      owner: 'מנהל עסקי',
    });
  for (const x of collateral.results)
    result.alerts.push({
      id: `collateral:${x.id}:${x.expiresOn}`,
      entityId: x.facilityId,
      title: 'תוקף בטוחה',
      detail: x.description,
      severity: x.expiresOn < result.asOf ? 'danger' : 'warning',
      dueOn: x.expiresOn,
      owner: 'מנהל מסגרות',
    });
  for (const x of approvals.results)
    result.alerts.push({
      id: `committee:${x.id}`,
      entityId: x.facilityId,
      title: 'תוקף אישור ועדה',
      detail: x.approver,
      severity: x.expiresOn < result.asOf ? 'danger' : 'warning',
      dueOn: x.expiresOn,
      owner: 'מנהל מסגרות',
    });
  for (const x of syncs.results)
    result.alerts.push({
      id: `index-sync:${x.id}`,
      entityId: 'indices',
      title: 'כשל בסנכרון מדד',
      detail: `סדרה ${x.seriesCode} · הנתונים הקודמים נשמרו`,
      severity: 'danger',
      dueOn: x.createdAt.slice(0, 10),
      owner: 'מנהל מערכת',
    });
  for (const x of valuations.results)
    result.alerts.push({
      id: `valuation:${x.requestId}:${x.occurredAt}`,
      entityId: x.requestId,
      title: 'שערוך ממתין לבירור',
      detail: x.message,
      severity: 'danger',
      dueOn: x.occurredAt.slice(0, 10),
      owner: 'מנהל ערבויות',
    });
  const resolved = new Set(resolutions.results.map((r) => r.id));
  result.alerts = result.alerts
    .filter((a) => !resolved.has(a.id))
    .sort((a, b) => a.dueOn.localeCompare(b.dueOn));
  return result;
}
