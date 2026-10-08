import { useQueryState } from '../lib/query-state';
import type { AuditEvent } from '../../shared/domain';
import { useApi } from '../lib/api';
import { datetime } from '../lib/format';
import { AuditChanges } from '../components/AuditChanges';
import { ErrorBox, Loading, Empty } from '../components/ui';

export function HistoryPanel({
  entityId = '',
  entityType = '',
  revision = 0,
}: {
  entityId?: string;
  entityType?: 'facility' | 'guarantee' | '';
  revision?: number;
}) {
  const [page, setPage] = useQueryState(`${entityType || 'audit'}.history.page`, 1),
    [search, setSearch] = useQueryState(`${entityType || 'audit'}.history.search`, '');
  const { data, error, loading } = useApi<{ items: AuditEvent[]; total: number }>(
    `/history?entityId=${encodeURIComponent(entityId)}&entityType=${entityType}&page=${page}&search=${encodeURIComponent(search)}`,
    revision,
  );
  return (
    <>
      <div className="filter-toolbar">
        <input
          aria-label="חיפוש היסטוריה"
          placeholder="פעולה, נימוק או משתמש…"
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            setPage(1);
          }}
        />
      </div>
      <ErrorBox message={error} />
      {loading ? (
        <Loading />
      ) : (
        <>
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  {['מועד', 'משתמש', 'פעולה', 'נימוק', 'פרטי שינוי'].map((t) => (
                    <th key={t}>{t}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {data?.items.map((e) => (
                  <tr key={e.id}>
                    <td>{datetime(e.createdAt)}</td>
                    <td>{e.actor}</td>
                    <td>{e.action}</td>
                    <td>{e.reason}</td>
                    <td>
                      <details>
                        <summary>לפני / אחרי</summary>
                        <AuditChanges event={e} />
                      </details>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {!data?.items.length && <Empty text="אין אירועים להצגה" />}
          <div className="pagination">
            <button
              className="button secondary"
              disabled={page === 1}
              onClick={() => setPage(page - 1)}
            >
              הקודם
            </button>
            <span>
              עמוד {page} · {data?.total ?? 0} אירועים
            </span>
            <button
              className="button secondary"
              disabled={page * 50 >= (data?.total ?? 0)}
              onClick={() => setPage(page + 1)}
            >
              הבא
            </button>
          </div>
        </>
      )}
    </>
  );
}
