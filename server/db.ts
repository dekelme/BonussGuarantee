import type { Database, DatabaseStatement } from './runtime-env';
import {
  today,
  type Facility,
  type Guarantee,
  type AuditEvent,
  type DocumentLink,
} from '../shared/domain';
type FacilityRow = Omit<
  Facility,
  'allowedTypes' | 'companyIds' | 'pricingRules' | 'committee' | 'documentFeeTiers'
> & {
  committee: string | null;
  pricingRules?: string;
  allowedTypes: string;
  companyIds: string;
  dayBasis: 360 | 365 | 366;
  documentFeeTiers: string;
};
type GuaranteeRow = Omit<Guarantee, 'pricing' | 'additionalBeneficiaryIds'> & {
  pricing: string;
  additionalBeneficiaryIds: string;
  createdBy: string;
  approvedBy: string | null;
  paymentReference: string;
};
export const guaranteeSelect = `SELECT r.*, g.number, g.issuedAt,
 (SELECT number FROM guarantee_number_reservations WHERE requestId=r.id) reservedNumber,
 c.name companyName, f.name facilityName, f.kind facilityKind, COALESCE(r.ownerId,f.companyId) ownerId,
 owner.name ownerName, b.name || COALESCE((SELECT group_concat(' / ' || extra.name, '') FROM json_each(r.additionalBeneficiaryIds) j JOIN beneficiaries extra ON extra.id=j.value), '') beneficiaryName FROM requests r JOIN companies c ON c.id=r.companyId JOIN facilities f ON f.id=r.facilityId JOIN companies owner ON owner.id=COALESCE(r.ownerId,f.companyId) JOIN beneficiaries b ON b.id=r.beneficiaryId LEFT JOIN guarantees g ON g.requestId=r.id`;
export const mapGuarantee = (r: GuaranteeRow) => ({
  ...r,
  pricing: JSON.parse(r.pricing) as Guarantee['pricing'],
  additionalBeneficiaryIds: JSON.parse(r.additionalBeneficiaryIds ?? '[]') as string[],
});
export async function getGuarantee(db: Database, id: string) {
  const row = await db
    .prepare(guaranteeSelect + ' WHERE r.id=?')
    .bind(id)
    .first<GuaranteeRow>();
  return row ? mapGuarantee(row) : null;
}
export async function getFacilities(
  db: Database,
  id?: string,
  listing?: {
    where: string;
    bindings: (string | number)[];
    order: string;
    limit: number;
    offset: number;
  },
) {
  const rows = await db
    .prepare(
      `SELECT f.*, c.name companyName, c.groupName companyGroup, f.limitMinor-f.activeMinor-f.reservedMinor availableMinor,(SELECT json_group_array(companyId) FROM facility_companies WHERE facilityId=f.id) companyIds,
      EXISTS(SELECT 1 FROM requests WHERE facilityId=f.id AND status='claimed' AND releasedAt IS NULL) claimHold,
      (SELECT json_object('id',a.id,'approvedOn',a.approvedOn,'expiresOn',a.expiresOn,'limitMinor',a.limitMinor,'restrictions',a.restrictions) FROM facility_approvals a WHERE a.facilityId=f.id AND a.approvedOn<=? ORDER BY a.approvedOn DESC,a.createdAt DESC,a.rowid DESC LIMIT 1) committee
      FROM facility_balances f JOIN companies c ON c.id=f.companyId ${listing ? listing.where : id ? 'WHERE f.id=?' : ''} ORDER BY ${listing?.order ?? 'f.name'} ${listing ? 'LIMIT ? OFFSET ?' : ''}`,
    )
    .bind(
      today(),
      ...(listing ? [...listing.bindings, listing.limit, listing.offset] : id ? [id] : []),
    )
    .all<FacilityRow>();
  return rows.results.map((r) => ({
    ...r,
    pricingBasis: r.dayBasis,
    documentFeeTiers: JSON.parse(r.documentFeeTiers ?? '[]') as Facility['documentFeeTiers'],
    committee: r.committee ? (JSON.parse(r.committee) as Facility['committee']) : null,
    pricingRules: JSON.parse(r.pricingRules ?? '[]') as Facility['pricingRules'],
    allowedTypes: JSON.parse(r.allowedTypes) as Facility['allowedTypes'],
    companyIds: JSON.parse(r.companyIds) as string[],
  }));
}
export async function getFacility(db: Database, id: string) {
  return (await getFacilities(db, id))[0] ?? null;
}

export async function getDocuments(
  db: Database,
  entityType: 'facility' | 'guarantee' | 'amendment',
  id: string,
) {
  return (
    await db
      .prepare(
        'SELECT d.*,d.actor actorId,u.name actor FROM documents d JOIN users u ON u.id=d.actor WHERE d.entityType=? AND d.entityId=? ORDER BY d.createdAt DESC,d.id',
      )
      .bind(entityType, id)
      .all<DocumentLink>()
  ).results;
}

/** Guard the whole batch, including audit/child records, rather than only its first UPDATE. */
export function guardedStatements(
  db: Database,
  condition: string,
  bindings: (string | number | null)[],
  statements: DatabaseStatement[],
) {
  const id = crypto.randomUUID();
  return [
    db
      .prepare(`INSERT INTO transaction_guards(id,valid) VALUES(?,EXISTS(${condition}))`)
      .bind(id, ...bindings),
    ...statements,
    db.prepare('DELETE FROM transaction_guards WHERE id=?').bind(id),
  ];
}

// Table/column names can only come from this internal allowlist, never request parameters.
export function versionedStatements(
  db: Database,
  table:
    | 'requests'
    | 'facilities'
    | 'companies'
    | 'beneficiaries'
    | 'fronters'
    | 'users'
    | 'system_settings'
    | 'agents'
    | 'agent_referrals'
    | 'guarantee_amendments',
  id: string,
  version: number,
  statements: DatabaseStatement[],
) {
  return guardedStatements(
    db,
    `SELECT 1 FROM ${table} WHERE ${table === 'system_settings' ? 'key' : 'id'}=? AND version=?`,
    [id, version],
    statements,
  );
}
export const eventStatement = (
  db: Database,
  e: {
    entityType: string;
    entityId: string;
    actor: string;
    action: string;
    before?: unknown;
    after?: unknown;
    reason: string;
  },
) =>
  db
    .prepare(
      'INSERT INTO events(id,entityType,entityId,actor,action,beforeJson,afterJson,reason) VALUES(?,?,?,?,?,?,?,?)',
    )
    .bind(
      crypto.randomUUID(),
      e.entityType,
      e.entityId,
      e.actor,
      e.action,
      e.before ? JSON.stringify(e.before) : null,
      e.after ? JSON.stringify(e.after) : null,
      e.reason,
    );
export async function getEvents(db: Database, id?: string) {
  return (
    await db
      .prepare(
        `SELECT e.*,u.name actor FROM events e JOIN users u ON u.id=e.actor ${id ? 'WHERE e.entityId=?' : ''} ORDER BY e.createdAt DESC LIMIT 200`,
      )
      .bind(...(id ? [id] : []))
      .all<AuditEvent>()
  ).results;
}
