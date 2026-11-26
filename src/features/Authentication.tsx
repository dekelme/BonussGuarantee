import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { LogIn, ShieldCheck } from 'lucide-react';
import { api } from '../lib/api';
import { ErrorBox, Loading } from '../components/ui';
import { PasswordInput } from '../components/PasswordInput';
import type { User } from '../../shared/domain';
import { RolePreviewWorkspace } from './role-preview/RolePreview';
import { clearPreviewSelection } from './role-preview/state';
type Session = { user: User; mustChangePassword: boolean };
export function Authentication({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session>(),
    [checking, setChecking] = useState(true),
    [error, setError] = useState('');
  const [email, setEmail] = useState(''),
    [password, setPassword] = useState(''),
    [verifiedPassword, setVerifiedPassword] = useState(''),
    [newPassword, setNewPassword] = useState(''),
    [confirmation, setConfirmation] = useState(''),
    [notice, setNotice] = useState(''),
    [busy, setBusy] = useState(false);
  function clearPasswords() {
    setPassword('');
    setVerifiedPassword('');
    setNewPassword('');
    setConfirmation('');
  }
  useEffect(() => {
    api<Session>('/auth/session')
      .then((result) => {
        setSession(result);
        setEmail(result.user.email);
      })
      .catch(() => {})
      .finally(() => setChecking(false));
    const expired = () => {
      clearPreviewSelection();
      setSession(undefined);
      clearPasswords();
      setNotice('');
      setError('הכניסה הסתיימה. יש להתחבר מחדש.');
    };
    window.addEventListener('session-expired', expired);
    return () => window.removeEventListener('session-expired', expired);
  }, []);
  useEffect(() => {
    if (!session) return;
    let timer: number;
    const reset = () => {
      clearTimeout(timer);
      timer = window.setTimeout(() => {
        clearPreviewSelection();
        void api('/auth/logout', {}).catch(() => {});
        setSession(undefined);
        clearPasswords();
        setNotice('');
        setError('המערכת ננעלה לאחר 15 דקות ללא פעילות.');
      }, 15 * 60000);
    };
    reset();
    window.addEventListener('pointerdown', reset);
    window.addEventListener('keydown', reset);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('pointerdown', reset);
      window.removeEventListener('keydown', reset);
    };
  }, [session]);
  async function submit(e: FormEvent) {
    e.preventDefault();
    setError('');
    setNotice('');
    if (session?.mustChangePassword && newPassword !== confirmation) {
      setError('הסיסמה החדשה והאימות אינם תואמים.');
      return;
    }
    setBusy(true);
    try {
      if (session?.mustChangePassword) {
        await api('/auth/password', { currentPassword: verifiedPassword || password, newPassword });
        clearPreviewSelection();
        setSession(undefined);
        clearPasswords();
        setNotice('הסיסמה עודכנה. יש להתחבר עם הסיסמה החדשה.');
      } else {
        const result = await api<Session>('/auth/login', { email, password });
        setSession(result);
        setEmail(result.user.email);
        setVerifiedPassword(result.mustChangePassword ? password : '');
        setPassword('');
      }
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function returnToLogin() {
    setBusy(true);
    setError('');
    try {
      await api('/auth/logout', {});
      setSession(undefined);
      clearPasswords();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  if (checking)
    return (
      <div className="login-screen">
        <Loading full />
      </div>
    );
  if (session && !session.mustChangePassword)
    return (
      <RolePreviewWorkspace key={session.user.id} user={session.user}>
        {children}
      </RolePreviewWorkspace>
    );
  return (
    <div className="login-screen">
      <section className="login-window">
        <aside className="login-brand">
          <img className="bonuss-logo" src="/bonuss-logo.png" alt="א.ר.א.ב. בונוס" />
          <span>ניהול ערבויות</span>
          <ShieldCheck size={32} />
        </aside>
        <form key={session ? 'change-password' : 'login'} onSubmit={submit} className="login-form">
          <h1>{session ? 'החלפת סיסמה' : 'כניסה למערכת'}</h1>
          <p>
            {session
              ? 'נדרשת החלפת סיסמה ראשונית או סיסמה שפג תוקפה.'
              : 'מרחב העבודה לניהול מסגרות וערבויות'}
          </p>
          {!session && (
            <label>
              דואר אלקטרוני
              <input
                dir="ltr"
                type="email"
                autoComplete="username"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
                autoFocus
              />
            </label>
          )}
          {(!session || !verifiedPassword) && (
            <label>
              {session ? 'סיסמה נוכחית' : 'סיסמה'}
              <PasswordInput
                aria-label={session ? 'סיסמה נוכחית' : 'סיסמה'}
                dir="ltr"
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                maxLength={128}
              />
            </label>
          )}
          {session && (
            <>
              <label>
                סיסמה חדשה
                <PasswordInput
                  aria-label="סיסמה חדשה"
                  dir="ltr"
                  autoComplete="new-password"
                  minLength={12}
                  maxLength={128}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  required
                />
                <small>לפחות 12 תווים, אות אחת וספרה אחת</small>
              </label>
              <label>
                אימות סיסמה חדשה
                <PasswordInput
                  aria-label="אימות סיסמה חדשה"
                  dir="ltr"
                  autoComplete="new-password"
                  maxLength={128}
                  value={confirmation}
                  onChange={(e) => setConfirmation(e.target.value)}
                  required
                />
              </label>
            </>
          )}
          <ErrorBox message={error} />
          {notice && <p role="status">{notice}</p>}
          <button className="button primary" disabled={busy}>
            <LogIn size={16} />
            {session ? 'שמירת סיסמה' : busy ? 'מתחבר…' : 'כניסה'}
          </button>
          {session && (
            <button
              type="button"
              className="button secondary"
              disabled={busy}
              onClick={returnToLogin}
            >
              חזרה לכניסה
            </button>
          )}
          <footer>הגישה אישית ומוגבלת למשתמשים מורשים. הפעולות במערכת מתועדות.</footer>
        </form>
      </section>
    </div>
  );
}
