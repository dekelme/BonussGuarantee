import type { Database } from './runtime-env';
import { Hono } from 'hono';
import { z } from 'zod';
import { canReviewRecord, type User } from '../shared/domain';
import {
  canReviewScope,
  canDecideReview,
  reviewScopes,
  type ReviewState,
  type ReviewTask,
} from '../shared/reviews';
import { getIssuanceReadiness, wordingReviewStatement } from './issuance';
import { deny, requirePermission, pageNumber, type AppContext } from './http';
import { eventStatement, getGuarantee, guardedStatements, versionedStatements } from './db';

export const reviews = new Hono<AppContext>();
const taskSelect = `SELECT t.id,t.roundId,rr.requestId,t.scope,t.assigneeId,u.name assigneeName,
 d.decision,a.name actorName,d.reason,d.createdAt decidedAt,rr.createdAt,rr.reason instructions,
 COALESCE(ct.current,0) current,ct.id currentTaskId
 FROM review_tasks t JOIN review_rounds rr ON rr.id=t.roundId JOIN users u ON u.id=t.assigneeId
 LEFT JOIN review_decisions d ON d.taskId=t.id LEFT JOIN users a ON a.id=d.actor
 LEFT JOIN current_review_tasks ct ON ct.id=t.id`;
export function getReviewReadiness(db: Database, id: string) {
  return db
    .prepare(
      'SELECT ready,roundId,current,returned FROM workflow_review_readiness WHERE requestId=?',
    )
    .bind(id)
    .first<Omit<ReviewState, 'tasks' | 'history'>>();
}
export async function getReviewState(db: Database, id: string): Promise<ReviewState> {
  const [state, rows] = await Promise.all([
    getReviewReadiness(db, id),
    db
      .prepare(
        taskSelect + ' WHERE rr.requestId=? ORDER BY ct.id IS NULL,rr.rowid DESC,t.scope LIMIT 100',
      )
      .bind(id)
      .all<ReviewTask & { currentTaskId: string | null }>(),
  ]);
  const tasks: ReviewTask[] = [],
    history: ReviewTask[] = [];
  for (const { currentTaskId, ...task } of rows.results) {
    if (currentTaskId) tasks.push(task);
    else history.push({ ...task, current: undefined });
  }
  return {
    ...(state ?? { ready: 1, roundId: null, current: 1, returned: 0 }),
    tasks,
    history,
  };
}
reviews.get('/reviewers', async (c) => {
  const rows = await c.env.DB.prepare(
    "SELECT id,name,email,role,canUnderwrite,canReviewLegal FROM users WHERE active=1 AND deletedAt IS NULL AND role IN ('approver','manager','admin') ORDER BY name",
  ).all<User>();
  return c.json(rows.results);
});
const pendingAmendments = `FROM guarantee_amendments a
 JOIN requests r ON r.id=a.requestId JOIN companies co ON co.id=r.companyId
 LEFT JOIN guarantees g ON g.requestId=a.requestId
 WHERE a.status='approval' AND r.version=a.baseVersion AND r.releasedAt IS NULL`;
reviews.get('/reviews/pending-amendments', async (c) => {
  const user = c.get('user');
  requirePermission(user, 'sensitive');
  const rows = await c.env.DB.prepare(
    `SELECT a.id,a.requestId,a.kind,co.name companyName,g.number
     ${pendingAmendments} ORDER BY a.createdAt,a.id`,
  ).all();
  return c.json(rows.results);
});
reviews.get('/reviews/counts', async (c) => {
  const user = c.get('user');
  const [tasks, amendments] = await Promise.all([
    c.env.DB.prepare(
      `SELECT COUNT(DISTINCT r.id) total FROM current_review_tasks t
      JOIN requests r ON r.id=t.requestId JOIN workflow_review_readiness w ON w.requestId=r.id
      WHERE t.assigneeId=? AND t.decision IS NULL AND w.returned=0 AND t.current=1
      AND r.status IN ('draft','approval','payment','ready')`,
    )
      .bind(user.id)
      .first<{ total: number }>(),
    ['manager', 'admin'].includes(user.role)
      ? c.env.DB.prepare('SELECT COUNT(*) total ' + pendingAmendments).first<{ total: number }>()
      : null,
  ]);
  return c.json({ total: (tasks?.total ?? 0) + (amendments?.total ?? 0) });
});
reviews.get('/reviews', async (c) => {
  const user = c.get('user'),
    page = pageNumber(c.req.query('page'));
  const mine = c.req.query('scope') !== 'all';
  const status = c.req.query('status') ?? 'pending';
  const filters = ['ct.id IS NOT NULL', "r.status IN ('draft','approval','payment','ready')"];
  const bindings: string[] = [];
  if (mine) {
    filters.push('(t.assigneeId=? OR r.createdBy=?)');
    bindings.push(user.id, user.id);
  }
  if (status === 'pending') filters.push('d.decision IS NULL AND w.returned=0 AND ct.current=1');
  else if (status === 'returned') filters.push("(d.decision='returned' OR ct.current IS NOT 1)");
  else if (status !== 'all') deny('סינון אישורים לא תקין', 422);
  const from =
    taskSelect +
    ` JOIN requests r ON r.id=rr.requestId JOIN companies co ON co.id=r.companyId
    JOIN workflow_review_readiness w ON w.requestId=r.id WHERE ${filters.join(' AND ')}`;
  const count = await c.env.DB.prepare('SELECT COUNT(*) total FROM (' + from + ')')
    .bind(...bindings)
    .first<{ total: number }>();
  const rows = await c.env.DB.prepare(
    from.replace(
      'SELECT t.id,',
      'SELECT t.id,co.name companyName,r.status requestStatus,w.returned,r.createdBy,',
    ) + ' ORDER BY rr.rowid DESC,t.scope LIMIT 20 OFFSET ?',
  )
    .bind(...bindings, (page - 1) * 20)
    .all<ReviewTask>();
  return c.json({ items: rows.results, total: count?.total ?? 0, pageSize: 20 });
});
reviews.get('/guarantees/:id/reviews', async (c) => {
  if (!(await getGuarantee(c.env.DB, c.req.param('id')))) deny('הערבות לא נמצאה', 404);
  return c.json(await getReviewState(c.env.DB, c.req.param('id')));
});
reviews.post('/guarantees/:id/reviews', async (c) => {
  const user = c.get('user');
  requirePermission(user, 'write');
  const x = z
    .object({
      version: z.number().int().positive(),
      reason: z.string().trim().min(3).max(2000),
      tasks: z
        .array(
          z.object({ scope: z.enum(['underwriting', 'legal']), assigneeId: z.string().min(1) }),
        )
        .min(1)
        .max(2),
    })
    .parse(await c.req.json());
  if (new Set(x.tasks.map((t) => t.scope)).size !== x.tasks.length)
    deny('כל שלב יכול להופיע פעם אחת', 422);
  const id = c.req.param('id'),
    g = await getGuarantee(c.env.DB, id);
  if (!g) deny('הערבות לא נמצאה', 404);
  const reopening =
    ['payment', 'ready'].includes(g.status) && ['manager', 'admin'].includes(user.role);
  if (!['draft', 'approval'].includes(g.status) && !reopening)
    deny(
      'אפשר לשלוח לבדיקות לפני אישור לתשלום בלבד. לתיקון מאוחר נדרשת החזרה לתפעול בידי מנהל.',
      422,
    );
  if (g.createdBy !== user.id && !['manager', 'admin'].includes(user.role))
    deny('רק יוצר הבקשה או מנהל רשאי להגדיר את שלבי הבדיקה', 403);
  const current = await getReviewState(c.env.DB, id);
  if (
    x.tasks.some(({ scope }) =>
      current.tasks.some((t) => t.scope === scope && t.current && t.decision === 'approved'),
    )
  )
    deny('בדיקה שכבר אושרה ונמצאת בתוקף נשמרת. יש לשלוח רק את הבדיקות שנדרשות.', 422);
  for (const task of x.tasks) {
    const reviewer = await c.env.DB.prepare(
      'SELECT * FROM users WHERE id=? AND active=1 AND deletedAt IS NULL',
    )
      .bind(task.assigneeId)
      .first<User>();
    if (
      !reviewer ||
      !canReviewScope(reviewer, task.scope) ||
      !canReviewRecord(reviewer, g.createdBy)
    )
      deny('יש לבחור מאשר פעיל עם הרשאה מתאימה, שאינו יוצר הבקשה (למעט מנהל מערכת)', 422);
  }
  const roundId = crypto.randomUUID();
  await c.env.DB.batch(
    versionedStatements(
      c.env.DB,
      'requests',
      id,
      x.version,
      guardedStatements(
        c.env.DB,
        `SELECT 1 WHERE NOT EXISTS(SELECT 1 FROM current_review_tasks
       WHERE requestId=? AND current=1 AND decision='approved' AND scope IN (SELECT value FROM json_each(?)))`,
        [id, JSON.stringify(x.tasks.map((t) => t.scope))],
        [
          c.env.DB.prepare(
            'INSERT INTO review_rounds(id,requestId,termsJson,actor,reason) SELECT ?,requestId,termsJson,?,? FROM workflow_review_terms WHERE requestId=?',
          ).bind(roundId, user.id, x.reason, id),
          ...x.tasks.map((t) =>
            c.env.DB.prepare(
              'INSERT INTO review_tasks(id,roundId,scope,assigneeId) VALUES(?,?,?,?)',
            ).bind(crypto.randomUUID(), roundId, t.scope, t.assigneeId),
          ),
          c.env.DB.prepare('UPDATE requests SET version=version+1 WHERE id=?').bind(id),
          eventStatement(c.env.DB, {
            entityType: 'guarantee',
            entityId: id,
            actor: user.id,
            action: 'שליחה לבדיקות חיתומיות ומשפטיות',
            after: { roundId, tasks: x.tasks },
            reason: x.reason,
          }),
        ],
      ),
    ),
  );
  return c.json({ id: roundId }, 201);
});
reviews.post('/guarantees/:id/reviews/:taskId', async (c) => {
  const x = z
    .object({
      decision: z.enum(['approved', 'returned']),
      reason: z.string().trim().min(3).max(2000),
    })
    .parse(await c.req.json());
  const user = c.get('user'),
    id = c.req.param('id'),
    taskId = c.req.param('taskId');
  const g = await getGuarantee(c.env.DB, id);
  if (!g) deny('הערבות לא נמצאה', 404);
  const state = await getReviewState(c.env.DB, id),
    task = state.tasks.find((t) => t.id === taskId);
  if (!task) deny('שלב הבדיקה לא נמצא בסבב הנוכחי', 404);
  if (!canDecideReview(user, task, g.createdBy)) deny('אין הרשאה להחלטה בשלב זה', 403);
  if (
    task.decision ||
    state.returned ||
    !task.current ||
    !['draft', 'approval', 'payment', 'ready'].includes(g.status)
  )
    deny('שלב הבדיקה השתנה או הבקשה הוחזרה. יש לרענן ולהגיש סבב בדיקה חדש לאחר התיקון.', 409);
  const approvingLegal = task.scope === 'legal' && x.decision === 'approved';
  const issuance = approvingLegal ? await getIssuanceReadiness(c.env.DB, id) : null;
  const draft = issuance?.draftId
    ? await c.env.DB.prepare('SELECT id,actor FROM documents WHERE id=?')
        .bind(issuance.draftId)
        .first<{ id: string; actor: string }>()
    : null;
  if (task.scope === 'legal' && x.decision === 'approved' && !draft)
    deny('לפני אישור משפטי יש לצרף את נוסח הערבות הנבדק בלשונית מסמכים', 422);
  if (draft && !canReviewRecord(user, draft.actor))
    deny('מעלה הנוסח אינו יכול לאשר את הנוסח שהעלה', 403);
  const statements = [
    c.env.DB.prepare(
      'INSERT INTO review_decisions(taskId,decision,actor,reason,draftDocumentId) VALUES(?,?,?,?,?)',
    ).bind(taskId, x.decision, user.id, x.reason, draft?.id ?? null),
    eventStatement(c.env.DB, {
      entityType: 'guarantee',
      entityId: id,
      actor: user.id,
      action: `${reviewScopes[task.scope]} — ${x.decision === 'approved' ? 'אושר' : 'הוחזר להבהרות'}`,
      before: task,
      after: { ...x, taskId, draftDocumentId: draft?.id ?? null },
      reason: x.reason,
    }),
  ];
  if (draft && !issuance?.wordingApproved)
    statements.push(
      wordingReviewStatement(c.env.DB, id, {
        id: crypto.randomUUID(),
        documentId: draft.id,
        decision: 'approved',
        actor: user.id,
        reference: `WORKFLOW-${taskId}`,
        reason: x.reason,
      }),
    );
  if (x.decision === 'returned')
    statements.push(
      c.env.DB.prepare(
        "UPDATE requests SET status='draft',approvedBy=NULL,version=version+1 WHERE id=?",
      ).bind(id),
    );
  // The trigger checks the current task for this scope and the exact reviewed document.
  await c.env.DB.batch(
    guardedStatements(
      c.env.DB,
      'SELECT 1 FROM current_review_tasks WHERE id=? AND requestId=? AND decision IS NULL',
      [taskId, id],
      statements,
    ),
  );
  return c.json({ ok: true });
});
