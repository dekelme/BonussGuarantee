import { CheckCircle2, Circle } from 'lucide-react';
import type {
  WorkflowChecklist as Checklist,
  WorkflowCheck,
} from '../../shared/workflow-checklist';
export function WorkflowChecklist({
  checklist,
  onOpen,
}: {
  checklist: Checklist;
  onOpen: (item: WorkflowCheck) => void;
}) {
  const pending = checklist.items.filter((item) => !item.done && !item.optional);
  return (
    <section className="workflow-checklist">
      <h3>תהליך הטיפול והמשך עבודה</h3>
      <p role="status">
        {checklist.readyToIssue
          ? 'כל תנאי החובה הושלמו. ניתן לרשום הנפקה באמצעות הפעולה בתחתית הכרטיס.'
          : checklist.items.length
            ? `טרם ניתן להנפיק: נותרו ${pending.length} שלבים או תנאים להשלמה.`
            : 'תהליך ההקמה הסתיים. להמשך טיפול השתמשו בשינויים והחזרה ובהיסטוריית הפעולות.'}
      </p>
      <ol>
        {checklist.items.map((item) => (
          <li key={item.id} className={item.done ? 'complete' : ''}>
            {item.done ? (
              <CheckCircle2 size={20} aria-label="הושלם" />
            ) : (
              <Circle size={20} aria-label={item.optional ? 'אופציונלי' : 'טרם הושלם'} />
            )}
            <div>
              <strong>{item.label}</strong>
              <small>באחריות: {item.owner}</small>
              {!item.done && item.detail && <small>{item.detail}</small>}
            </div>
            {!item.done && (
              <button type="button" className="button secondary" onClick={() => onOpen(item)}>
                מעבר לטיפול
              </button>
            )}
          </li>
        ))}
      </ol>
    </section>
  );
}
