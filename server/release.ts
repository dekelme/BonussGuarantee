import type { Database } from './runtime-env';
import { today } from '../shared/domain';
import { getGuarantee, versionedStatements, guardedStatements, eventStatement } from './db';

/** Retry-safe expiry release. A concurrent claim or extension invalidates the entire batch. */
export async function releaseExpired(db: Database, asOf = today()) {
  const due = await db
    .prepare(
      "SELECT id FROM requests WHERE status IN ('active','expired') AND releasedAt IS NULL AND endsOn<? ORDER BY endsOn,id LIMIT 1000",
    )
    .bind(asOf)
    .all<{ id: string }>();
  let released = 0;
  for (const { id } of due.results) {
    const g = await getGuarantee(db, id);
    if (!g || g.releasedAt || !['active', 'expired'].includes(g.status) || g.endsOn >= asOf)
      continue;
    const releasedAt = new Date().toISOString();
    const reason = 'שחרור אוטומטי לאחר סיום יום תוקף הערבות, ללא דרישת חילוט פתוחה';
    try {
      await db.batch(
        guardedStatements(
          db,
          "SELECT 1 FROM requests WHERE id=? AND status IN ('active','expired') AND releasedAt IS NULL AND endsOn<?",
          [id, asOf],
          versionedStatements(db, 'requests', id, g.version, [
            db
              .prepare(
                "INSERT INTO release_authorizations(id,requestId,requestVersion,actor,businessDate,releasedAt,reference,reason,action) VALUES(?,?,?,'system-expiry',?,?,?,?,'return')",
              )
              .bind(
                crypto.randomUUID(),
                id,
                g.version,
                asOf,
                releasedAt,
                'AUTO-EXPIRY:' + g.endsOn,
                reason,
              ),
            db
              .prepare(
                "UPDATE requests SET status='returned',releasedAt=?,version=version+1 WHERE id=?",
              )
              .bind(releasedAt, id),
            eventStatement(db, {
              entityType: 'guarantee',
              entityId: id,
              actor: 'system-expiry',
              action: 'שחרור אוטומטי בתום התוקף',
              before: g,
              after: { ...g, status: 'returned', releasedAt, version: g.version + 1 },
              reason,
            }),
          ]),
        ),
      );
      released++;
    } catch (e) {
      if (!(e instanceof Error) || !e.message.includes('STALE_VERSION')) throw e;
      // The next scheduled pass will re-read a concurrently changed record.
    }
  }
  return { released };
}
