import { createContext, useContext, useState, type ReactNode } from 'react';
import { roleLabels, type User } from '../../../shared/domain';
import { isPreviewRole, previewRoles, type PreviewRole } from '../../../shared/role-preview';
import { restorePreviewSelection, savePreviewSelection } from './state';
import './role-preview.css';

type Preview = { role?: PreviewRole; change: (role?: PreviewRole) => void };
const Context = createContext<Preview | undefined>(undefined);

export function RolePreviewWorkspace({ user, children }: { user: User; children: ReactNode }) {
  const [role, setRole] = useState<PreviewRole | undefined>(() => restorePreviewSelection(user));
  function change(next?: PreviewRole) {
    savePreviewSelection(next, user.id);
    setRole(next);
  }
  if (user.role !== 'admin') return children;
  return (
    <Context.Provider value={{ role, change }}>
      <div className={role ? 'role-preview-shell is-previewing' : 'role-preview-shell'}>
        {role && (
          <aside className="role-preview-banner" aria-label="תצוגת תפקיד פעילה" dir="rtl">
            <span>
              תצוגת תפקיד: <strong>{roleLabels[role]}</strong> · צפייה בלבד
            </span>
            <button className="button" onClick={() => change()}>
              חזרה ל{user.name}
            </button>
          </aside>
        )}
        {/* Remount clears open forms and cached admin responses on every switch. */}
        <div key={role ?? 'real-account'} className="role-preview-workspace">
          {children}
        </div>
      </div>
    </Context.Provider>
  );
}

export function RolePreviewSettings() {
  const preview = useContext(Context);
  if (!preview) return null;
  return (
    <section className="role-preview-settings" aria-labelledby="role-preview-title">
      <div>
        <h2 id="role-preview-title">תצוגת תפקידים</h2>
        <p>כלי זמני למנהל מערכת: הצגת המסכים והכפתורים לפי תפקיד, ללא שמירת שינויים.</p>
      </div>
      <label>
        תפקיד לתצוגה
        <select
          value={preview.role ?? 'admin'}
          onChange={(event) =>
            preview.change(isPreviewRole(event.target.value) ? event.target.value : undefined)
          }
        >
          <option value="admin">מנהל מערכת — תצוגה רגילה</option>
          {previewRoles.map((role) => (
            <option key={role} value={role}>
              {roleLabels[role]}
            </option>
          ))}
        </select>
      </label>
      <small>
        התצוגה נשמרת ברענון. חזרה לחשבון דרך הפס הירוק. מאשר מוצג ללא הרשאות חיתום ומשפט ייעודיות.
      </small>
    </section>
  );
}
