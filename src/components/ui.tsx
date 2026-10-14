import { useEffect, useRef, type ReactNode, type FormEvent } from 'react';
import { X, Check, ChevronLeft, LoaderCircle, Inbox } from 'lucide-react';
import { pipeline, statuses, type Status } from '../../shared/domain';
export function Badge({ status }: { status: Status }) {
  return (
    <span className={`badge status-${status}`}>
      <i />
      {statuses[status]}
    </span>
  );
}
export function Progress({ status, full = false }: { status: Status; full?: boolean }) {
  if (status === 'cancelled') return <div className="form-note">הבקשה בוטלה · לא הונפקה ערבות</div>;
  const index = pipeline.indexOf(status);
  const isClosed = index < 0;
  return (
    <div
      className={`workflow ${full ? 'workflow-full' : ''}`}
      aria-label={`שלב: ${statuses[status]}`}
    >
      <div
        className="workflow-track"
        role="progressbar"
        aria-valuenow={isClosed ? 100 : Math.round(((index + 1) / 5) * 100)}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuetext={statuses[status]}
      >
        {pipeline.map((s, i) => (
          <span key={s} className={i <= index || isClosed ? 'done' : ''}>
            <b>{i < index || isClosed ? <Check size={full ? 14 : 10} /> : full ? i + 1 : null}</b>
            {full && <small>{statuses[s]}</small>}
          </span>
        ))}
      </div>
      {!full && (
        <div className="progress-caption">
          <span>{isClosed ? statuses[status] : `שלב ${index + 1} מתוך 5`}</span>
          <span>
            {index >= 0 && index < 4 ? `הבא: ${statuses[pipeline[index + 1]]}` : 'ההנפקה הושלמה'}
          </span>
        </div>
      )}
    </div>
  );
}
export function Modal({
  title,
  subtitle,
  children,
  onClose,
  wide = false,
}: {
  title: string;
  subtitle?: string;
  children: ReactNode;
  onClose: () => void;
  wide?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    const previous = document.activeElement;
    dialog?.showModal();
    return () => {
      dialog?.close();
      if (previous instanceof HTMLElement) previous.focus();
    };
  }, []);
  return (
    <dialog
      ref={ref}
      className={`modal ${wide ? 'wide' : ''}`}
      onCancel={onClose}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <header className="modal-head">
        <div>
          <h2>{title}</h2>
          {subtitle && <p>{subtitle}</p>}
        </div>
        <button className="icon-button" aria-label="סגירה" onClick={onClose}>
          <X size={20} />
        </button>
      </header>
      {children}
    </dialog>
  );
}
/** Keep actions reachable while long modal forms scroll independently. */
export function ModalForm({
  children,
  onSubmit,
  onCancel,
  busy,
  submitLabel,
  error,
}: {
  children: ReactNode;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
  onCancel: () => void;
  busy: boolean;
  submitLabel: string;
  error: string;
}) {
  return (
    <form className="modal-form" onSubmit={onSubmit}>
      <div className="modal-body">{children}</div>
      <footer className="modal-footer">
        <ErrorBox message={error} />
        <div className="modal-form-actions">
          <button type="button" className="button secondary" disabled={busy} onClick={onCancel}>
            ביטול
          </button>
          <button className="button primary" disabled={busy}>
            {busy ? 'שומר…' : submitLabel}
          </button>
        </div>
      </footer>
    </form>
  );
}
export function Field({
  label,
  children,
  hint,
}: {
  label: string;
  children: ReactNode;
  hint?: string;
}) {
  return (
    <label className="field">
      <span>{label}</span>
      {children}
      {hint && <small>{hint}</small>}
    </label>
  );
}
export function Empty({
  text = 'אין רשומות להצגה',
  children,
}: {
  text?: string;
  children?: ReactNode;
}) {
  return (
    <div className="empty">
      <Inbox size={34} />
      <h3>{text}</h3>
      {children}
    </div>
  );
}
export function Loading() {
  return (
    <div className="loading">
      <LoaderCircle className="spin" size={24} />
      <span>טוען נתונים…</span>
    </div>
  );
}
export function ErrorBox({ message }: { message: string }) {
  return message ? (
    <div className="error" role="alert">
      {message}
    </div>
  ) : null;
}
export function SectionHead({
  title,
  subtitle,
  action,
  onAction,
}: {
  title: string;
  subtitle?: string;
  action?: string;
  onAction?: () => void;
}) {
  return (
    <div className="section-head">
      <div>
        <h2>{title}</h2>
        {subtitle && <p>{subtitle}</p>}
      </div>
      {action && onAction && (
        <button className="text-button" onClick={onAction}>
          {action}
          <ChevronLeft size={16} />
        </button>
      )}
    </div>
  );
}
