import { CheckCircle2, Circle } from 'lucide-react';
import type {
  WorkflowChecklist as Checklist,
  WorkflowCheck,
} from '../../shared/workflow-checklist';
export function nextWorkflowCheck(checklist: Checklist, priority: string[]) {
  const pending = checklist.items.filter((item) => !item.done && !item.optional);
  return priority.map((id) => pending.find((item) => item.id === id)).find(Boolean) ?? pending[0];
}
export function WorkflowChecklist({
  checklist,
  priority,
  canOpen,
  onOpen,
  onIssue,
}: {
  checklist: Checklist;
  priority: string[];
  canOpen: (item: WorkflowCheck) => boolean;
  onOpen: (item: WorkflowCheck) => void;
  onIssue?: () => void;
}) {
  const pending = checklist.items.filter((item) => !item.done && !item.optional);
  const next = nextWorkflowCheck(checklist, priority);
  const history = checklist.items.filter((item) => item.done || item.optional);
  const showRow = (item: WorkflowCheck) => (
    <li key={item.id} className={item.done ? 'complete' : ''}>
      {item.done ? (
        <CheckCircle2 size={15} aria-label="הושלם" />
      ) : (
        <Circle size={15} aria-label={item.optional ? 'אופציונלי' : 'טרם הושלם'} />
      )}
      <div>
        <strong>{item.label}</strong>
        {!item.done && <small>באחריות: {item.owner}</small>}
        {!item.done && item.detail && <small>{item.detail}</small>}
      </div>
      {!item.done && canOpen(item) && (
        <button type="button" className="button secondary" onClick={() => onOpen(item)}>
          מעבר לטיפול
        </button>
      )}
    </li>
  );
  return (
    <section className="workflow-checklist">
      <h3>תהליך הטיפול והמשך עבודה</h3>
      {checklist.readyToIssue ? (
        <div className="workflow-next">
          <strong>כל תנאי החובה הושלמו. הערבות מוכנה להנפקה.</strong>
          {onIssue && (
            <button type="button" className="button primary" onClick={onIssue}>
              מעבר להנפקה
            </button>
          )}
        </div>
      ) : next ? (
        <div className="workflow-next">
          <div>
            <strong>הפעולה הבאה · {next.label}</strong>
            <small>באחריות {next.owner}</small>
            {next.detail && <small>{next.detail}</small>}
          </div>
          {canOpen(next) && (
            <button type="button" className="button primary" onClick={() => onOpen(next)}>
              מעבר לטיפול
            </button>
          )}
        </div>
      ) : (
        <p>תהליך ההקמה הסתיים. להמשך טיפול השתמשו בשינויים והחזרה ובהיסטוריית הפעולות.</p>
      )}
      {pending.length > 1 && <ol>{pending.filter((item) => item !== next).map(showRow)}</ol>}
      {history.length > 0 && (
        <details className="request-options">
          <summary>שלבים שהושלמו ופעולות רשות ({history.length})</summary>
          <ol>{history.map(showRow)}</ol>
        </details>
      )}
    </section>
  );
}
