import { SearchableSelect } from '../components/SearchableSelect';
import { useQueryState, updateView } from '../lib/query-state';
import { useApi } from '../lib/api';
import { reviewScopes, type ReviewTask } from '../../shared/reviews';
import { Empty, ErrorBox, Loading } from '../components/ui';
import { can, type User } from '../../shared/domain';

interface QueueTask extends ReviewTask {
  companyName: string;
  requestStatus: string;
  current: number;
  returned: number;
}
export function Reviews({
  revision,
  user,
  onNew,
}: {
  revision: number;
  user: User;
  onNew: () => void;
}) {
  const [scope, setScope] = useQueryState('reviews.scope', 'mine', ['mine', 'all']);
  const [status, setStatus] = useQueryState('reviews.status', 'pending', [
    'pending',
    'returned',
    'all',
  ]);
  const [page, setPage] = useQueryState('reviews.page', 1);
  const amendments = useApi<
    { id: string; requestId: string; kind: string; companyName: string; number: string }[]
  >(can(user.role, 'sensitive') ? '/reviews/pending-amendments' : null, revision);
  const { data, error, loading } = useApi<{ items: QueueTask[]; total: number; pageSize: number }>(
    `/reviews?${new URLSearchParams({ scope, status, page: String(page) })}`,
    revision,
  );
  return (
    <section className="panel">
      <h2>תור עבודה — אישורים</h2>
      {can(user.role, 'write') && (
        <button className="button primary" onClick={onNew}>
          בקשת ערבות חדשה
        </button>
      )}
      <p className="form-note">בדיקות שנשלחו אליך ובקשות שפתחת. חיתום ומשפטי מטופלים במקביל.</p>
      {!!amendments.data?.length && (
        <div className="info-box">
          <h3>שינויים בערבויות הממתינים לאישור ({amendments.data.length})</h3>
          <ul>
            {amendments.data.map((a) => (
              <li key={a.id}>
                <button
                  type="button"
                  className="button secondary"
                  onClick={() =>
                    updateView(
                      {
                        guarantee: a.requestId,
                        'guarantee.tab': 'changes',
                        'guarantee.change': a.id,
                      },
                      'push',
                    )
                  }
                >
                  {a.number ?? a.requestId.slice(0, 8)} · {a.companyName} ·{' '}
                  {a.kind === 'earlyReturn' ? 'החזרה מוקדמת' : 'שינוי ערבות'}
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
      <ErrorBox message={amendments.error} />
      <div className="filter-toolbar">
        <SearchableSelect
          label="תחום תור העבודה"
          value={scope}
          onValueChange={(selection) => {
            setScope(selection);
            setPage(1);
          }}
        >
          <option value="mine">המשימות והבקשות שלי</option>
          <option value="all">כל הבקשות</option>
        </SearchableSelect>
        <SearchableSelect
          label="מצב אישור"
          value={status}
          onValueChange={(selection) => {
            setStatus(selection);
            setPage(1);
          }}
        >
          <option value="pending">ממתינות לבדיקה</option>
          <option value="returned">הוחזרו / דורשות בדיקה מחדש</option>
          <option value="all">כל המצבים</option>
        </SearchableSelect>
      </div>
      <ErrorBox message={error} />
      {loading ? (
        <Loading />
      ) : data?.items.length ? (
        <>
          <div className="table-scroll">
            <table className="data-table">
              <thead>
                <tr>
                  <th>חברה</th>
                  <th>שלב</th>
                  <th>אחראי</th>
                  <th>מצב</th>
                  <th>מי אישר / מועד</th>
                  <th>הערות</th>
                  <th>בקשה</th>
                </tr>
              </thead>
              <tbody>
                {data.items.map((t) => (
                  <tr key={t.id}>
                    <td>{t.companyName}</td>
                    <td>{reviewScopes[t.scope]}</td>
                    <td>{t.assigneeName}</td>
                    <td>
                      {t.decision === 'returned'
                        ? 'הוחזרה לתפעול'
                        : !t.current
                          ? 'נדרשת בדיקה חדשה'
                          : t.decision === 'approved'
                            ? 'אושר'
                            : 'ממתינה לבדיקה'}
                    </td>
                    <td>
                      {t.actorName ?? '—'}
                      {t.decidedAt && (
                        <small>{new Date(t.decidedAt).toLocaleString('he-IL')}</small>
                      )}
                    </td>
                    <td>{t.reason ?? t.instructions}</td>
                    <td>
                      <button
                        className="button secondary"
                        onClick={() =>
                          updateView({ guarantee: t.requestId, 'guarantee.tab': 'reviews' }, 'push')
                        }
                      >
                        פתיחת הבקשה
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="pagination">
            <button
              className="button secondary"
              disabled={page <= 1}
              onClick={() => setPage(page - 1)}
            >
              הקודם
            </button>
            <span>
              {page} / {Math.max(1, Math.ceil(data.total / data.pageSize))}
            </span>
            <button
              className="button secondary"
              disabled={page * data.pageSize >= data.total}
              onClick={() => setPage(page + 1)}
            >
              הבא
            </button>
          </div>
        </>
      ) : (
        <Empty text="אין בקשות המתאימות לסינון" />
      )}
    </section>
  );
}
