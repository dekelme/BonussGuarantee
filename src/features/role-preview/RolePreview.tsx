import { SearchableSelect } from '../../components/SearchableSelect';
import { createContext, useContext, useState, type ReactNode } from 'react';
import { roleLabels, type Role, type User } from '../../../shared/domain';
import {
  canPreviewRoles,
  isPreviewRole,
  previewRoles,
  type PreviewRole,
} from '../../../shared/role-preview';
import { restorePreviewSelection, savePreviewSelection } from './state';
import './role-preview.css';

type Preview = { role?: PreviewRole; originalRole: Role; change: (role?: PreviewRole) => void };
const Context = createContext<Preview | undefined>(undefined);

export function RolePreviewWorkspace({ user, children }: { user: User; children: ReactNode }) {
  const [role, setRole] = useState<PreviewRole | undefined>(() => restorePreviewSelection(user));
  function change(next?: PreviewRole) {
    savePreviewSelection(next, user.id);
    setRole(next);
  }
  if (!canPreviewRoles(user.role)) return children;
  return (
    <Context.Provider value={{ role, originalRole: user.role, change }}>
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
        <p>כלי זמני למנהלים: הצגת המסכים והכפתורים לפי תפקיד, ללא שמירת שינויים.</p>
      </div>
      <label>
        תפקיד לתצוגה
        <SearchableSelect
          label="תפקיד לתצוגה"
          value={preview.role ?? 'real-account'}
          onValueChange={(selection) =>
            preview.change(isPreviewRole(selection) ? selection : undefined)
          }
        >
          <option value="real-account">{roleLabels[preview.originalRole]} — תצוגה רגילה</option>
          {previewRoles
            .filter((role) => role !== preview.originalRole)
            .map((role) => (
              <option key={role} value={role}>
                {roleLabels[role]}
              </option>
            ))}
        </SearchableSelect>
      </label>
      <small>
        התצוגה נשמרת ברענון. חזרה לחשבון דרך הפס הירוק. מאשר מוצג ללא הרשאות חיתום ומשפט ייעודיות.
      </small>
    </section>
  );
}
