import { createRemoteJWKSet, jwtVerify } from 'jose';
import { HTTPException } from 'hono/http-exception';
import type { User } from '../shared/domain';
import { tokenHash } from './password';
import type { RuntimeEnv } from './runtime-env';
export interface Account extends User {
  active: number;
  passwordHash: string | null;
  passwordChangedAt: string | null;
  mustChangePassword: number;
  failedAttempts: number;
  lockedAt: string | null;
  lastSeenAt: string;
  version: number;
}
export const publicUser = (u: Account) => ({
  id: u.id,
  name: u.name,
  email: u.email,
  role: u.role,
  canUnderwrite: u.canUnderwrite ?? 0,
  canReviewLegal: u.canReviewLegal ?? 0,
});
export const sessionCookieName = (env: RuntimeEnv) => env.SESSION_COOKIE_NAME ?? 'bonus_session';
export const cookieToken = (request: Request, env: RuntimeEnv) => {
  const prefix = sessionCookieName(env) + '=';
  return (
    request.headers
      .get('cookie')
      ?.split(';')
      .map((x) => x.trim())
      .find((x) => x.startsWith(prefix))
      ?.slice(prefix.length) ?? ''
  );
};
export const passwordExpired = (u: Account) =>
  !!u.mustChangePassword ||
  !u.passwordChangedAt ||
  Date.parse(u.passwordChangedAt) < Date.now() - 180 * 86400000;
export async function checkPerimeter(request: Request, env: Env) {
  if (env.ENVIRONMENT !== 'production') return;
  // Only an explicit deployment setting disables the additional Access perimeter.
  // Application passwords, sessions and permissions remain required in this mode.
  if (env.ACCESS_MODE === 'password') return;
  if (!env.ACCESS_TEAM_DOMAIN || !env.ACCESS_AUD)
    throw new HTTPException(503, {
      message: 'נדרשת הגדרת Cloudflare Access עם אימות רב־שלבי לסביבת הייצור',
    });
  try {
    const issuer = `https://${env.ACCESS_TEAM_DOMAIN}`;
    const { payload } = await jwtVerify(
      request.headers.get('Cf-Access-Jwt-Assertion') ?? '',
      createRemoteJWKSet(new URL(`${issuer}/cdn-cgi/access/certs`)),
      { issuer, audience: env.ACCESS_AUD, algorithms: ['RS256'] },
    );
    if (typeof payload.email !== 'string' || !payload.email.trim())
      throw new Error('Missing identity');
    return payload.email.trim().toLowerCase();
  } catch {
    throw new HTTPException(401, { message: 'נדרשת הזדהות ארגונית' });
  }
}
export async function authenticate(request: Request, env: RuntimeEnv): Promise<Account> {
  const now = Date.now(),
    hash = tokenHash(cookieToken(request, env));
  const user = await env.DB.prepare(
    `SELECT u.* FROM users u JOIN sessions s ON s.userId=u.id
    WHERE s.tokenHash=? AND s.expiresAt>? AND s.lastSeenAt>? AND u.active=1 AND u.lockedAt IS NULL`,
  )
    .bind(hash, now, now - 15 * 60000)
    .first<Account>();
  if (!user || Date.parse(user.lastSeenAt) < now - 90 * 86400000)
    throw new HTTPException(401, { message: 'יש להתחבר למערכת מחדש' });
  await env.DB.batch([
    env.DB.prepare('UPDATE sessions SET lastSeenAt=? WHERE tokenHash=?').bind(now, hash),
    env.DB.prepare('UPDATE users SET lastSeenAt=? WHERE id=?').bind(
      new Date(now).toISOString(),
      user.id,
    ),
  ]);
  return user;
}
