import { z } from 'zod';
/** Shared by paginated lists and exports so the downloaded rows match the active filters. */
export function guaranteeFilters(q: Record<string, string>) {
  const conditions: string[] = [],
    bindings: (string | number)[] = [];
  if (q.issuedOnly === 'true') conditions.push('g.number IS NOT NULL');
  if (q.fronterMode === 'external') conditions.push('r.fronterId IS NOT NULL');
  if (q.search) {
    conditions.push(
      '(g.number LIKE ? OR r.externalNumber LIKE ? OR c.name LIKE ? OR c.registration LIKE ? OR b.name LIKE ? OR r.contractNumber LIKE ? OR EXISTS (SELECT 1 FROM json_each(r.additionalBeneficiaryIds) j JOIN beneficiaries bx ON bx.id=j.value WHERE bx.name LIKE ?))',
    );
    bindings.push(...Array<string>(7).fill(`%${q.search.slice(0, 200)}%`));
  }
  if (q.status === 'pipeline')
    conditions.push("r.status IN ('draft','approval','payment','ready')");
  else if (q.status) {
    conditions.push('r.status=?');
    bindings.push(q.status);
  }
  const columns = {
    facilityId: 'r.facilityId',
    companyId: 'r.companyId',
    type: 'r.type',
    fronterId: 'r.fronterId',
    groupName: 'COALESCE(r.groupSnapshot,c.groupName)',
    industry: 'c.industry',
    currency: 'r.currency',
  };
  if (q.beneficiaryId) {
    conditions.push(
      '(r.beneficiaryId=? OR EXISTS (SELECT 1 FROM json_each(r.additionalBeneficiaryIds) j WHERE j.value=?))',
    );
    bindings.push(q.beneficiaryId.slice(0, 200), q.beneficiaryId.slice(0, 200));
  }
  if (q.beneficiaryKind) {
    conditions.push(
      '(b.kind=? OR EXISTS (SELECT 1 FROM json_each(r.additionalBeneficiaryIds) j JOIN beneficiaries bx ON bx.id=j.value WHERE bx.kind=?))',
    );
    bindings.push(q.beneficiaryKind.slice(0, 200), q.beneficiaryKind.slice(0, 200));
  }
  for (const [key, column] of Object.entries(columns))
    if (q[key]) {
      conditions.push(`${column}=?`);
      bindings.push(q[key].slice(0, 200));
    }
  for (const [key, column, operator] of [
    ['startsFrom', 'r.startsOn', '>='],
    ['startsTo', 'r.startsOn', '<='],
    ['endsFrom', 'r.endsOn', '>='],
    ['endsTo', 'r.endsOn', '<='],
  ])
    if (q[key]) {
      conditions.push(`${column}${operator}?`);
      bindings.push(z.iso.date().parse(q[key]));
    }
  for (const [key, operator] of [
    ['amountFrom', '>='],
    ['amountTo', '<='],
  ])
    if (q[key]) {
      conditions.push(`r.principalMinor${operator}?`);
      bindings.push(Math.round(z.coerce.number().min(0).max(1e10).parse(q[key]) * 100));
    }
  return { where: conditions.length ? ' WHERE ' + conditions.join(' AND ') : '', bindings };
}
