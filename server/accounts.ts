import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { z } from 'zod';
import { cookieToken, passwordExpired, publicUser, sessionCookieName, type Account } from './auth';
import {
  hashPassword,
  newToken,
  tokenHash,
  verifyPassword,
  passwordSchema as password,
} from './password';
import { eventStatement, versionedStatements } from './db';
import { pageNumber, type AppContext } from './http';
export const accounts = new Hono<AppContext>();
const role = z.enum(['viewer', 'operator', 'approver', 'manager', 'admin']);
const cookie = (name: string, secure: boolean, value: string, seconds = 28800) =>
  `${name}=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${seconds}${secure ? '; Secure' : ''}`;
const invalid = () =>
  new HTTPException(401, {
    message: 'פרטי הכניסה אינם תקינים או שהחשבון אינו פעיל. במקרה של נעילה יש לפנות למנהל המערכת.',
  });
accounts.post('/auth/login', async (c) => {
  const input = z
    .object({ email: z.string().email().max(254), password: z.string().min(1).max(128) })
    .parse(await c.req.json());
  if (c.get('accessEmail') && c.get('accessEmail') !== input.email.trim().toLowerCase())
    throw invalid();
  const now = Date.now(),
    key = tokenHash(c.req.header('CF-Connecting-IP') ?? 'local');
  const limit = await c.env.DB.prepare(
    `INSERT INTO login_limits(key,windowStart,attempts) VALUES(?,?,1)
    ON CONFLICT(key) DO UPDATE SET attempts=CASE WHEN windowStart<? THEN 1 ELSE attempts+1 END,
    windowStart=CASE WHEN windowStart<? THEN excluded.windowStart ELSE windowStart END RETURNING attempts`,
  )
    .bind(key, now, now - 15 * 60000, now - 15 * 60000)
    .first<{ attempts: number }>();
  if ((limit?.attempts ?? 100) > 30)
    throw new HTTPException(429, { message: 'בוצעו ניסיונות רבים. ניתן לנסות שוב בעוד 15 דקות.' });
  const user = await c.env.DB.prepare('SELECT * FROM users WHERE email=? COLLATE NOCASE')
    .bind(input.email.trim())
    .first<Account>();
  const valid = await verifyPassword(
    input.password,
    user?.passwordHash ?? `scrypt-v1$${'0'.repeat(48)}$${'0'.repeat(128)}`,
  );
  if (
    !user ||
    !user.active ||
    user.lockedAt ||
    Date.parse(user.lastSeenAt) < now - 90 * 86400000 ||
    !valid
  ) {
    if (user) {
      c.set('user', publicUser(user));
      await c.env.DB.prepare(
        `UPDATE users SET failedAttempts=failedAttempts+1,
        lockedAt=CASE WHEN failedAttempts>=4 THEN COALESCE(lockedAt,?) ELSE lockedAt END WHERE id=?`,
      )
        .bind(new Date(now).toISOString(), user.id)
        .run();
    }
    throw invalid();
  }
  c.set('user', publicUser(user));
  const token = newToken();
  const result = await c.env.DB.batch([
    c.env.DB.prepare(
      `INSERT INTO sessions(tokenHash,userId,createdAt,lastSeenAt,expiresAt)
      SELECT ?,id,?,?,? FROM users WHERE id=? AND active=1 AND lockedAt IS NULL AND passwordHash=?`,
    ).bind(tokenHash(token), now, now, now + 8 * 3600000, user.id, user.passwordHash),
    c.env.DB.prepare(
      'UPDATE users SET failedAttempts=0,lastSeenAt=? WHERE id=? AND passwordHash=?',
    ).bind(new Date(now).toISOString(), user.id, user.passwordHash),
    c.env.DB.prepare('DELETE FROM sessions WHERE expiresAt<? OR lastSeenAt<?').bind(
      now,
      now - 15 * 60000,
    ),
  ]);
  if (!result[0].meta.changes) throw invalid();
  c.header(
    'Set-Cookie',
    cookie(sessionCookieName(c.env), new URL(c.req.url).protocol === 'https:', token),
  );
  return c.json({ user: publicUser(user), mustChangePassword: passwordExpired(user) });
});
accounts.get('/auth/session', (c) =>
  c.json({ user: c.get('user'), mustChangePassword: passwordExpired(c.get('account')) }),
);
accounts.post('/auth/logout', async (c) => {
  await c.env.DB.prepare('DELETE FROM sessions WHERE tokenHash=?')
    .bind(tokenHash(cookieToken(c.req.raw, c.env)))
    .run();
  c.header(
    'Set-Cookie',
    cookie(sessionCookieName(c.env), new URL(c.req.url).protocol === 'https:', '', 0),
  );
  return c.json({ ok: true });
});
accounts.post('/auth/password', async (c) => {
  const input = z
    .object({ currentPassword: z.string().max(128), newPassword: password })
    .parse(await c.req.json());
  const user = c.get('account');
  if (!user.passwordHash || !(await verifyPassword(input.currentPassword, user.passwordHash)))
    throw new HTTPException(422, { message: 'הסיסמה הנוכחית אינה נכונה.' });
  if (input.currentPassword === input.newPassword)
    throw new HTTPException(422, { message: 'הסיסמה החדשה צריכה להיות שונה מהקודמת' });
  const hash = await hashPassword(input.newPassword);
  await c.env.DB.batch(
    versionedStatements(c.env.DB, 'users', user.id, user.version, [
      c.env.DB.prepare(
        `UPDATE users SET passwordHash=?,passwordChangedAt=?,mustChangePassword=0,version=version+1 WHERE id=? AND version=?`,
      ).bind(hash, new Date().toISOString(), user.id, user.version),
      eventStatement(c.env.DB, {
        entityType: 'user',
        entityId: user.id,
        actor: user.id,
        action: 'password_changed',
        reason: 'החלפת סיסמה אישית',
      }),
      c.env.DB.prepare('DELETE FROM sessions WHERE userId=?').bind(user.id),
    ]),
  );
  c.header(
    'Set-Cookie',
    cookie(sessionCookieName(c.env), new URL(c.req.url).protocol === 'https:', '', 0),
  );
  return c.json({ ok: true });
});
accounts.use('/users*', async (c, next) => {
  if (c.get('user').role !== 'admin')
    throw new HTTPException(403, { message: 'נדרשת הרשאת מנהל מערכת' });
  await next();
});
accounts.get('/users', async (c) =>
  c.json(
    (
      await c.env.DB.prepare(
        `SELECT id,email,name,role,canUnderwrite,canReviewLegal,active,lastSeenAt,mustChangePassword,failedAttempts,lockedAt,version FROM users WHERE deletedAt IS NULL AND id NOT IN ('system-index','system-expiry') ORDER BY name`,
      ).all()
    ).results,
  ),
);
accounts.get('/security-log', async (c) => {
  if (!['admin', 'manager'].includes(c.get('user').role))
    throw new HTTPException(403, { message: 'נדרשת הרשאת ביקורת' });
  const page = pageNumber(c.req.query('page')),
    failed = c.req.query('failed') === 'true';
  const where = failed ? ' WHERE a.status>=400' : '';
  const count = await c.env.DB.prepare(`SELECT COUNT(*) total FROM access_logs a${where}`).first<{
    total: number;
  }>();
  const rows = await c.env.DB.prepare(
    `SELECT a.id,a.actor,COALESCE(u.name,a.actor) name,a.method,a.path,a.status,a.sourceIp,a.createdAt FROM access_logs a LEFT JOIN users u ON u.id=a.actor${where} ORDER BY a.createdAt DESC LIMIT 50 OFFSET ?`,
  )
    .bind((page - 1) * 50)
    .all();
  return c.json({ items: rows.results, total: count?.total ?? 0, page });
});
accounts.post('/users', async (c) => {
  const input = z
    .object({
      name: z.string().trim().min(2).max(100),
      email: z.string().email().max(254),
      role,
      canUnderwrite: z.boolean().default(false),
      canReviewLegal: z.boolean().default(false),
      password,
      reason: z.string().trim().min(3).max(1000),
    })
    .parse(await c.req.json());
  const id = crypto.randomUUID(),
    hash = await hashPassword(input.password);
  const after = {
    name: input.name,
    email: input.email.toLowerCase(),
    role: input.role,
    canUnderwrite: input.canUnderwrite,
    canReviewLegal: input.canReviewLegal,
  };
  await c.env.DB.batch([
    c.env.DB.prepare(
      `INSERT INTO users(id,name,email,role,passwordHash,passwordChangedAt,canUnderwrite,canReviewLegal) VALUES(?,?,?,?,?,?,?,?)`,
    ).bind(
      id,
      input.name,
      after.email,
      input.role,
      hash,
      new Date().toISOString(),
      Number(input.canUnderwrite),
      Number(input.canReviewLegal),
    ),
    eventStatement(c.env.DB, {
      entityType: 'user',
      entityId: id,
      actor: c.get('user').id,
      action: 'user_created',
      after,
      reason: input.reason,
    }),
  ]);
  return c.json({ id }, 201);
});
accounts.post('/users/:id', async (c) => {
  const input = z
    .object({
      name: z.string().trim().min(2).max(100),
      role,
      canUnderwrite: z.boolean().optional(),
      canReviewLegal: z.boolean().optional(),
      active: z.boolean(),
      version: z.number().int(),
      reason: z.string().trim().min(3).max(1000),
      newPassword: password.optional(),
      unlock: z.boolean().optional(),
    })
    .parse(await c.req.json());
  const id = c.req.param('id');
  if (id === c.get('user').id && (!input.active || input.role !== 'admin'))
    throw new HTTPException(422, {
      message: 'לא ניתן להסיר את הרשאת מנהל המערכת של החשבון המחובר',
    });
  const before = await c.env.DB.prepare('SELECT * FROM users WHERE id=? AND deletedAt IS NULL')
    .bind(id)
    .first<Account>();
  if (!before) throw new HTTPException(404, { message: 'המשתמש לא נמצא' });
  const resettingPassword = input.newPassword !== undefined;
  const unlock = resettingPassword || input.unlock === true;
  const updatedAt = new Date().toISOString();
  const hash = input.newPassword ? await hashPassword(input.newPassword) : before.passwordHash;
  await c.env.DB.batch(
    versionedStatements(c.env.DB, 'users', id, input.version, [
      c.env.DB.prepare(
        `UPDATE users SET name=?,role=?,active=?,canUnderwrite=?,canReviewLegal=?,passwordHash=?,passwordChangedAt=?,mustChangePassword=?,
      lockedAt=?,failedAttempts=?,lastSeenAt=?,version=version+1 WHERE id=? AND version=?`,
      ).bind(
        input.name,
        input.role,
        input.active ? 1 : 0,
        input.canUnderwrite === undefined
          ? (before.canUnderwrite ?? 0)
          : Number(input.canUnderwrite),
        input.canReviewLegal === undefined
          ? (before.canReviewLegal ?? 0)
          : Number(input.canReviewLegal),
        hash,
        resettingPassword ? updatedAt : before.passwordChangedAt,
        resettingPassword ? 1 : before.mustChangePassword,
        unlock ? null : before.lockedAt,
        unlock ? 0 : before.failedAttempts,
        unlock ? updatedAt : before.lastSeenAt,
        id,
        input.version,
      ),
      eventStatement(c.env.DB, {
        entityType: 'user',
        entityId: id,
        actor: c.get('user').id,
        action: 'user_updated',
        before: { ...publicUser(before), active: before.active },
        after: {
          name: input.name,
          role: input.role,
          active: input.active,
          canUnderwrite: input.canUnderwrite ?? !!before.canUnderwrite,
          canReviewLegal: input.canReviewLegal ?? !!before.canReviewLegal,
          passwordReset: resettingPassword,
          unlocked: unlock,
        },
        reason: input.reason,
      }),
      c.env.DB.prepare('DELETE FROM sessions WHERE userId=?').bind(id),
    ]),
  );
  return c.json({ ok: true });
});
accounts.post('/users/:id/delete', async (c) => {
  const input = z
    .object({
      version: z.number().int().positive(),
      reason: z.string().trim().min(3).max(1000),
    })
    .parse(await c.req.json());
  const id = c.req.param('id');
  if (id === c.get('user').id)
    throw new HTTPException(422, { message: 'לא ניתן למחוק את החשבון המחובר' });
  if (['system-index', 'system-expiry'].includes(id))
    throw new HTTPException(422, { message: 'לא ניתן למחוק את חשבון סנכרון המדדים' });
  const before = await c.env.DB.prepare('SELECT * FROM users WHERE id=? AND deletedAt IS NULL')
    .bind(id)
    .first<Account>();
  if (!before) throw new HTTPException(404, { message: 'המשתמש לא נמצא' });
  const deletedAt = new Date().toISOString();
  await c.env.DB.batch(
    versionedStatements(c.env.DB, 'users', id, input.version, [
      c.env.DB.prepare(
        'UPDATE users SET deletedAt=?,active=0,passwordHash=NULL,version=version+1 WHERE id=? AND version=?',
      ).bind(deletedAt, id, input.version),
      c.env.DB.prepare('DELETE FROM sessions WHERE userId=?').bind(id),
      eventStatement(c.env.DB, {
        entityType: 'user',
        entityId: id,
        actor: c.get('user').id,
        action: 'user_deleted',
        before: { ...publicUser(before), active: before.active },
        after: { deletedAt },
        reason: input.reason,
      }),
    ]),
  );
  return c.json({ ok: true });
});
