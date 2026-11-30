import { SearchableSelect } from '../components/SearchableSelect';
import { useQueryState } from '../lib/query-state';
import { useState, type FormEvent } from 'react';
import { Plus, Pencil, KeyRound, Trash2 } from 'lucide-react';
import { can, roleLabels, type Bootstrap, type User } from '../../shared/domain';
import { api, useApi } from '../lib/api';
import { Modal, ErrorBox, Loading } from '../components/ui';
import { PasswordInput } from '../components/PasswordInput';
import { SecurityLog, Numbering } from './SystemRegisters';
import { RolePreviewSettings } from '../features/role-preview/RolePreview';
import { IndustrySectors } from '../features/IndustrySectors';
import { PaymentTransferSettings } from '../features/PaymentTransferSettings';
type Account = User & {
  active: number;
  lastSeenAt: string;
  mustChangePassword: number;
  failedAttempts: number;
  lockedAt: string | null;
  version: number;
};
const inactiveForTooLong = (account: Account) =>
  Date.parse(account.lastSeenAt) < Date.now() - 90 * 86400000;

export function Administration({
  bootstrap,
  onChanged,
}: {
  bootstrap: Bootstrap;
  onChanged: () => void;
}) {
  const [revision, setRevision] = useState(0),
    [editing, setEditing] = useState<Account | 'new'>(),
    [deleting, setDeleting] = useState<Account>(),
    [resetting, setResetting] = useState<Account>(),
    [notice, setNotice] = useState(''),
    [tab, setTab] = useQueryState('settings.tab', 'users', [
      'users',
      'password',
      'security',
      'numbering',
      'sectors',
      'transfer',
    ]);
  const admin = bootstrap.user.role === 'admin';
  function refreshUsers() {
    setRevision((x) => x + 1);
    onChanged();
  }
  return (
    <>
      <div className="page-heading">
        <div>
          <div className="eyebrow">הגדרות</div>
          <h1>ניהול המערכת</h1>
        </div>
      </div>
      <RolePreviewSettings />
      <div className="tabs">
        {bootstrap.paymentTransferEditable && (
          <button className={tab === 'transfer' ? 'active' : ''} onClick={() => setTab('transfer')}>
            פרטי העברה
          </button>
        )}
        {can(bootstrap.user.role, 'sensitive') && (
          <button className={tab === 'sectors' ? 'active' : ''} onClick={() => setTab('sectors')}>
            ענפי משק
          </button>
        )}
        {admin && (
          <button
            className={tab === 'numbering' ? 'active' : ''}
            onClick={() => setTab('numbering')}
          >
            מספור ערבויות
          </button>
        )}
        {admin && (
          <>
            <button
              className={tab === 'security' ? 'active' : ''}
              onClick={() => setTab('security')}
            >
              בקרת גישה
            </button>
          </>
        )}
        <button className={tab === 'users' ? 'active' : ''} onClick={() => setTab('users')}>
          משתמשים והרשאות
        </button>
        <button className={tab === 'password' ? 'active' : ''} onClick={() => setTab('password')}>
          הסיסמה שלי
        </button>
      </div>
      {tab === 'transfer' && bootstrap.paymentTransferEditable ? (
        <PaymentTransferSettings />
      ) : tab === 'sectors' && can(bootstrap.user.role, 'sensitive') ? (
        <IndustrySectors onChanged={onChanged} />
      ) : tab === 'numbering' && admin ? (
        <Numbering />
      ) : tab === 'security' && admin ? (
        <SecurityLog />
      ) : tab === 'password' ? (
        <PasswordForm />
      ) : admin ? (
        <Users
          revision={revision}
          notice={notice}
          onEdit={setEditing}
          onDelete={setDeleting}
          onReset={(u) => {
            setNotice('');
            setResetting(u);
          }}
          currentUserId={bootstrap.user.id}
        />
      ) : (
        <section className="panel">
          <p className="form-note">
            ניהול משתמשים זמין למנהל מערכת בלבד. התפקיד שלך: {roleLabels[bootstrap.user.role]}.
          </p>
        </section>
      )}
      {editing && (
        <UserForm
          account={editing}
          onClose={() => setEditing(undefined)}
          onSaved={() => {
            setEditing(undefined);
            refreshUsers();
          }}
        />
      )}
      {resetting && (
        <ResetUserPassword
          account={resetting}
          onClose={() => setResetting(undefined)}
          onReset={() => {
            setNotice(`הסיסמה של ${resetting.name} אופסה. אפשר להתחבר עם הסיסמה הזמנית.`);
            setResetting(undefined);
            refreshUsers();
          }}
        />
      )}
      {deleting && (
        <DeleteUser
          account={deleting}
          onClose={() => setDeleting(undefined)}
          onDeleted={() => {
            setDeleting(undefined);
            refreshUsers();
          }}
        />
      )}
    </>
  );
}
function Users({
  revision,
  notice,
  onEdit,
  onDelete,
  onReset,
  currentUserId,
}: {
  revision: number;
  notice: string;
  onEdit: (u: Account | 'new') => void;
  onDelete: (u: Account) => void;
  onReset: (u: Account) => void;
  currentUserId: string;
}) {
  const { data, error, loading } = useApi<Account[]>('/users', revision);
  return (
    <section className="panel">
      <div className="section-head">
        <div>
          <h2>משתמשים</h2>
          <p>חשבונות אישיים, תפקידים ובקרת גישה</p>
        </div>
        <button className="button primary" onClick={() => onEdit('new')}>
          <Plus size={16} />
          הוספת משתמש
        </button>
      </div>
      <ErrorBox message={error} />
      {notice && <p role="status">{notice}</p>}
      {loading ? (
        <Loading />
      ) : (
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                {['שם', 'דואר אלקטרוני', 'תפקיד', 'מצב', 'כניסה אחרונה', 'פעולות'].map((x) => (
                  <th key={x}>{x}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {data?.map((u) => (
                <tr key={u.id}>
                  <td>{u.name}</td>
                  <td dir="ltr">{u.email}</td>
                  <td>{roleLabels[u.role]}</td>
                  <td>
                    {!u.active
                      ? 'מושבת'
                      : u.lockedAt
                        ? 'נעול עקב ניסיונות כניסה'
                        : inactiveForTooLong(u)
                          ? 'נעול עקב חוסר פעילות'
                          : u.mustChangePassword
                            ? 'ממתין לכניסה עם סיסמה זמנית'
                            : 'פעיל'}
                  </td>
                  <td>{new Date(u.lastSeenAt).toLocaleString('he-IL')}</td>
                  <td>
                    <button className="button secondary" onClick={() => onEdit(u)}>
                      <Pencil size={14} />
                      עריכה
                    </button>
                    <button className="button secondary" onClick={() => onReset(u)}>
                      <KeyRound size={14} />
                      איפוס סיסמה
                    </button>
                    <button
                      className="button secondary"
                      disabled={u.id === currentUserId || u.id === 'system-index'}
                      onClick={() => onDelete(u)}
                      aria-label={`מחיקת ${u.name}`}
                    >
                      <Trash2 size={14} /> מחיקה
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="form-note">
        איפוס סיסמה משחרר חשבון נעול ומנתק את החיבורים הקיימים. כל שינוי נשמר ביומן הביקורת.
      </p>
    </section>
  );
}
function ResetUserPassword({
  account,
  onClose,
  onReset,
}: {
  account: Account;
  onClose: () => void;
  onReset: () => void;
}) {
  const [password, setPassword] = useState(''),
    [reason, setReason] = useState(''),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const action = account.active ? 'איפוס סיסמה' : 'איפוס סיסמה והפעלת חשבון';
  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await api(`/users/${account.id}`, {
        name: account.name,
        role: account.role,
        active: true,
        version: account.version,
        reason,
        newPassword: password,
      });
      onReset();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal title={action} onClose={onClose}>
      <form onSubmit={submit} className="entity-form">
        <p>
          <strong>{account.name}</strong> (<bdi>{account.email}</bdi>)
        </p>
        <label>
          סיסמה זמנית
          <PasswordInput
            aria-label="סיסמה זמנית"
            dir="ltr"
            autoComplete="new-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
            minLength={12}
            maxLength={128}
          />
          <small>לפחות 12 תווים, אות אחת וספרה אחת</small>
        </label>
        <label>
          סיבת האיפוס
          <textarea
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            required
            minLength={3}
            maxLength={1000}
          />
        </label>
        <p className="form-note">
          {account.active ? 'האיפוס ישחרר נעילה קיימת.' : 'האיפוס יפעיל את החשבון המושבת.'} בכניסה
          הבאה המשתמש יתחבר עם הסיסמה הזמנית ויבחר סיסמה חדשה.
        </p>
        <ErrorBox message={error} />
        <div className="modal-footer">
          <button type="button" className="button secondary" disabled={busy} onClick={onClose}>
            ביטול
          </button>
          <button className="button primary" disabled={busy}>
            {busy ? 'מאפס…' : action}
          </button>
        </div>
      </form>
    </Modal>
  );
}
function DeleteUser({
  account,
  onClose,
  onDeleted,
}: {
  account: Account;
  onClose: () => void;
  onDeleted: () => void;
}) {
  const [reason, setReason] = useState(''),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await api(`/users/${account.id}/delete`, { version: account.version, reason });
      onDeleted();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal title="מחיקת משתמש" onClose={onClose}>
      <form onSubmit={submit} className="entity-form">
        <p>
          למחוק את המשתמש <strong>{account.name}</strong> (<bdi>{account.email}</bdi>)?
        </p>
        <p className="form-note">
          המשתמש יוסר מרשימת המשתמשים והגישה שלו תבוטל מיד. פעולותיו ופרטי הזיהוי שלו יישמרו
          בהיסטוריית הביקורת.
        </p>
        <label>
          סיבת המחיקה
          <textarea
            required
            minLength={3}
            maxLength={1000}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
        </label>
        <ErrorBox message={error} />
        <div className="modal-footer">
          <button type="button" className="button secondary" disabled={busy} onClick={onClose}>
            ביטול
          </button>
          <button className="button primary" disabled={busy}>
            {busy ? 'מוחק…' : 'מחיקת משתמש'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
function UserForm({
  account,
  onClose,
  onSaved,
}: {
  account: Account | 'new';
  onClose: () => void;
  onSaved: () => void;
}) {
  const u = account === 'new' ? undefined : account;
  const [name, setName] = useState(u?.name ?? ''),
    [email, setEmail] = useState(u?.email ?? ''),
    [role, setRole] = useState<User['role']>(u?.role ?? 'viewer'),
    [canUnderwrite, setUnderwrite] = useState(!!u?.canUnderwrite),
    [canReviewLegal, setLegal] = useState(!!u?.canReviewLegal),
    [active, setActive] = useState(u?.active !== 0),
    [password, setPassword] = useState(''),
    [reason, setReason] = useState(''),
    [unlock, setUnlock] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await api(
        u ? `/users/${u.id}` : '/users',
        u
          ? {
              name,
              role,
              canUnderwrite,
              canReviewLegal,
              active,
              version: u.version,
              reason,
              unlock,
            }
          : { name, email, role, password, reason, canUnderwrite, canReviewLegal },
      );
      onSaved();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal title={u ? 'עריכת משתמש' : 'הוספת משתמש'} onClose={onClose}>
      <form onSubmit={submit} className="entity-form">
        <div className="form-grid">
          <label>
            שם מלא
            <input value={name} onChange={(e) => setName(e.target.value)} required minLength={2} />
          </label>
          <label>
            דואר אלקטרוני
            <input
              dir="ltr"
              type="email"
              disabled={!!u}
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
            />
          </label>
          <label>
            תפקיד
            <SearchableSelect
              label="תפקיד"
              value={role}
              onValueChange={(selection) => setRole(selection as User['role'])}
            >
              {Object.entries(roleLabels).map(([v, l]) => (
                <option key={v} value={v}>
                  {l}
                </option>
              ))}
            </SearchableSelect>
          </label>
          {!u && (
            <label>
              סיסמה זמנית
              <PasswordInput
                dir="ltr"
                autoComplete="new-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                minLength={12}
                maxLength={128}
              />
            </label>
          )}
          <div className="full-width">
            {role === 'approver' ? (
              <>
                <label className="check-option">
                  <input
                    type="checkbox"
                    checked={canUnderwrite}
                    onChange={(e) => setUnderwrite(e.target.checked)}
                  />
                  אישור חיתומי
                </label>
                <label className="check-option">
                  <input
                    type="checkbox"
                    checked={canReviewLegal}
                    onChange={(e) => setLegal(e.target.checked)}
                  />
                  אישור משפטי
                </label>
              </>
            ) : ['manager', 'admin'].includes(role) ? (
              <small>מנהל מורשה לשני סוגי הבדיקות.</small>
            ) : null}
          </div>
          {u && (
            <>
              <label>
                <input
                  type="checkbox"
                  checked={active}
                  onChange={(e) => setActive(e.target.checked)}
                />
                חשבון פעיל
              </label>
              {(u.lockedAt || inactiveForTooLong(u)) && (
                <label>
                  <input
                    type="checkbox"
                    checked={unlock}
                    onChange={(e) => setUnlock(e.target.checked)}
                  />
                  פתיחת נעילה ללא איפוס סיסמה
                </label>
              )}
            </>
          )}
          <label className="span-2">
            נימוק לשינוי
            <textarea
              required
              minLength={3}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </label>
        </div>
        {!u && <p className="form-note">בכניסה הראשונה המשתמש יבחר סיסמה חדשה.</p>}
        <ErrorBox message={error} />
        <div className="modal-footer">
          <button type="button" className="button secondary" onClick={onClose}>
            ביטול
          </button>
          <button className="button primary" disabled={busy}>
            {busy ? 'שומר…' : 'שמירה'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
function PasswordForm() {
  const [currentPassword, setCurrent] = useState(''),
    [newPassword, setNew] = useState(''),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      await api('/auth/password', { currentPassword, newPassword });
      window.dispatchEvent(new Event('session-expired'));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="panel">
      <form className="password-form" onSubmit={submit}>
        <h2>החלפת סיסמה</h2>
        <label>
          סיסמה נוכחית
          <input
            type="password"
            autoComplete="current-password"
            value={currentPassword}
            onChange={(e) => setCurrent(e.target.value)}
            required
          />
        </label>
        <label>
          סיסמה חדשה
          <input
            type="password"
            autoComplete="new-password"
            value={newPassword}
            onChange={(e) => setNew(e.target.value)}
            minLength={12}
            maxLength={128}
            required
          />
        </label>
        <p>לפחות 12 תווים, אותיות וספרות. לאחר העדכון יהיה צורך להתחבר מחדש.</p>
        <ErrorBox message={error} />
        <button className="button primary" disabled={busy}>
          <KeyRound size={16} />
          עדכון סיסמה
        </button>
      </form>
    </section>
  );
}
