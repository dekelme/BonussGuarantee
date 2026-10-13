import { facilityViewSchema } from '../shared/facility-view';
import { today } from '../shared/domain';

/** SQL identifiers are fixed here; query-string values are only bound parameters. */
export function facilitySearch(raw: Record<string, string>) {
  const q = facilityViewSchema.parse(raw);
  const conditions: string[] = ["f.kind='credit'"];
  const bindings: (string | number)[] = [];
  if (q.search) {
    conditions.push(
      '(f.name LIKE ? OR c.name LIKE ? OR c.groupName LIKE ? OR c.registration LIKE ?)',
    );
    bindings.push(...Array<string>(4).fill(`%${q.search}%`));
  }
  if (q.status) {
    conditions.push(
      "(CASE WHEN f.status IN ('active','renewal','runoff') AND f.expiresOn<? THEN 'expired' ELSE f.status END)=?",
    );
    bindings.push(today(), q.status);
  }
  const ratio = '(100.0*(f.activeMinor+f.reservedMinor)/f.limitMinor)';
  if (q.risk === 'danger') {
    conditions.push(`${ratio}>=?`);
    bindings.push(q.danger);
  }
  if (q.risk === 'warning') {
    conditions.push(`${ratio}>=? AND ${ratio}<?`);
    bindings.push(q.warning, q.danger);
  }
  if (q.risk === 'normal') {
    conditions.push(`${ratio}<?`);
    bindings.push(q.warning);
  }
  const columns = {
    name: 'f.name',
    available: '(f.limitMinor-f.activeMinor-f.reservedMinor)',
    actual: '(1.0*f.activeMinor/f.limitMinor)',
    committed: ratio,
    expiry: 'f.expiresOn',
  };
  return {
    where: conditions.length ? ' WHERE ' + conditions.join(' AND ') : '',
    bindings,
    order: `${columns[q.sort]} ${q.direction === 'desc' ? 'DESC' : 'ASC'}, f.id`,
    view: q,
  };
}
