import type { AuditEvent } from '../../shared/domain';

/** One presentation for the immutable before/after snapshots in all audit screens. */
export function AuditChanges({ event }: { event: Pick<AuditEvent, 'beforeJson' | 'afterJson'> }) {
  return (
    <div className="audit-values">
      {[
        ['לפני', event.beforeJson],
        ['אחרי', event.afterJson],
      ].map(([label, json]) => (
        <div key={label}>
          <b>{label}</b>
          <pre dir="ltr">{json ? JSON.stringify(JSON.parse(json), null, 2) : '—'}</pre>
        </div>
      ))}
    </div>
  );
}
