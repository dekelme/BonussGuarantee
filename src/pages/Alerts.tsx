import { useQueryState } from '../lib/query-state';
import { useState, type FormEvent } from 'react';
import { BellRing } from 'lucide-react';
import { can, type Alert, type Bootstrap, type Portfolio } from '../../shared/domain';
import { api, useApi } from '../lib/api';
import { date, datetime } from '../lib/format';
import { Empty, ErrorBox, Field, Loading, Modal } from '../components/ui';

export function Alerts({
  data,
  bootstrap,
  onSelect,
  onChanged,
}: {
  data: Portfolio;
  bootstrap: Bootstrap;
  onSelect: (id: string) => void;
  onChanged: () => void;
}) {
  const [filter, setFilter] = useQueryState('alerts.severity', 'all', [
      'all',
      'danger',
      'warning',
      'info',
    ]),
    [view, setView] = useQueryState('alerts.view', 'open', ['open', 'resolved']);
  const [selected, setSelected] = useState<Alert>(),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const alerts = data.alerts.filter((a) => filter === 'all' || a.severity === filter);
  async function resolve(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selected) return;
    const reason = new FormData(event.currentTarget).get('reason');
    setBusy(true);
    setError('');
    try {
      await api('/alerts/resolve', { id: selected.id, reason });
      setSelected(undefined);
      onChanged();
    } catch (error) {
      setError((error as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <div className="page-heading">
        <div>
          <h1>מרכז ההתראות</h1>
          <p>תאריכי יעד, בקשות שממתינות וניצולי מסגרות.</p>
        </div>
        <span className="count-pill">{data.alerts.length} פתוחות</span>
      </div>
      <div className="tabs">
        <button className={view === 'open' ? 'active' : ''} onClick={() => setView('open')}>
          פתוחות
        </button>
        <button className={view === 'resolved' ? 'active' : ''} onClick={() => setView('resolved')}>
          טופלו
        </button>
      </div>
      {view === 'resolved' ? (
        <ResolvedAlerts onSelect={onSelect} />
      ) : (
        <section className="panel">
          <div className="filter-toolbar">
            <div className="tabs compact">
              {[
                ['all', 'כל ההתראות'],
                ['danger', 'דחוף'],
                ['warning', 'לתשומת לב'],
                ['info', 'מעקב'],
              ].map(([key, label]) => (
                <button
                  key={key}
                  className={filter === key ? 'active' : ''}
                  onClick={() => setFilter(key)}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
          {!alerts.length ? (
            <Empty text="אין התראות פתוחות בתצוגה הזו" />
          ) : (
            <div className="operations-alerts">
              {alerts.map((alert) => (
                <article key={alert.id}>
                  <div className={`alert-icon ${alert.severity}`}>
                    <BellRing size={21} />
                  </div>
                  <div>
                    <button className="row-link" onClick={() => onSelect(alert.entityId)}>
                      {alert.title}
                    </button>
                    <p>{alert.detail}</p>
                    <small>
                      {alert.owner} · יעד {date(alert.dueOn)}
                    </small>
                  </div>
                  {can(bootstrap.user.role, 'write') &&
                    !alert.id.startsWith('pending-payment:') && (
                      <button
                        className="button secondary"
                        onClick={() => {
                          setSelected(alert);
                          setError('');
                        }}
                      >
                        תיעוד טיפול
                      </button>
                    )}
                </article>
              ))}
            </div>
          )}
        </section>
      )}
      {selected && (
        <Modal
          title="תיעוד טיפול בהתראה"
          subtitle={selected.title}
          onClose={() => setSelected(undefined)}
        >
          <form onSubmit={resolve} className="modal-body">
            <p>{selected.detail}</p>
            <Field label="מה נעשה לטיפול בהתראה? *">
              <textarea name="reason" rows={3} required minLength={3} maxLength={500} />
            </Field>
            <ErrorBox message={error} />
            <div className="modal-footer">
              <button className="button primary" disabled={busy}>
                {busy ? 'שומר…' : 'סימון כטופל'}
              </button>
            </div>
          </form>
        </Modal>
      )}
    </>
  );
}

function ResolvedAlerts({ onSelect }: { onSelect: (id: string) => void }) {
  const [page, setPage] = useQueryState('alerts.page', 1);
  const { data, error, loading } = useApi<{
    items: {
      id: string;
      actor: string;
      reason: string;
      createdAt: string;
      snapshotJson: string | null;
    }[];
    total: number;
  }>(`/alerts/resolved?page=${page}`);
  return (
    <section className="panel">
      <ErrorBox message={error} />
      {loading ? (
        <Loading />
      ) : (
        <>
          <div className="operations-alerts">
            {data?.items.map((item) => {
              const alert = item.snapshotJson ? (JSON.parse(item.snapshotJson) as Alert) : null;
              return (
                <article key={item.id}>
                  <div>
                    <strong>
                      {alert ? (
                        <button className="row-link" onClick={() => onSelect(alert.entityId)}>
                          {alert.title}
                        </button>
                      ) : (
                        'התראה שטופלה לפני הוספת תמונת המצב'
                      )}
                    </strong>
                    <p>{item.reason}</p>
                    <small>
                      {item.actor} · {datetime(item.createdAt)}
                    </small>
                    {alert && (
                      <small>
                        {alert.owner} · יעד מקורי {date(alert.dueOn)}
                      </small>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
          {!data?.items.length && <Empty text="אין התראות שטופלו" />}
          <div className="pagination">
            <button
              className="button secondary"
              disabled={page === 1}
              onClick={() => setPage(page - 1)}
            >
              הקודם
            </button>
            <span>
              עמוד {page} · {data?.total ?? 0} התראות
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
    </section>
  );
}
