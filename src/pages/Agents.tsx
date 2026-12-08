import { SearchableSelect } from '../components/SearchableSelect';
import { NumberInput } from '../components/NumberInput';
import { ResourceReference } from '../components/ResourceReference';
import { updateView, useQueryState } from '../lib/query-state';
import { useState, type FormEvent } from 'react';
import {
  settlementMethods,
  commissionQuarterFields,
  type Agent,
  type CommissionEntry,
  type CommissionQuarterField,
  type Referral,
} from '../../shared/agents';
import { can, today, type User } from '../../shared/domain';
import { api, useApi } from '../lib/api';
import { money, date } from '../lib/format';
import { Field, Modal, ModalForm, Loading, ErrorBox, Empty } from '../components/ui';
import { CommissionTable } from '../features/AgentCommissions';
import { AgentSettlementReport } from '../features/AgentSettlementReport';

export function Agents({
  user,
  onSelect,
  revision: externalRevision,
}: {
  user: User;
  onSelect: (id: string) => void;
  revision: number;
}) {
  const [revision, setRevision] = useState(0),
    [page, setPage] = useQueryState('agents.page', 1),
    [search, setSearch] = useQueryState('agents.search', ''),
    [editing, setEditing] = useState<Agent | 'new'>(),
    [requestedTab, setTab] = useQueryState('agents.tab', 'agents', [
      'agents',
      'referrals',
      'commissions',
      'movements',
      'settlements',
    ]),
    [agentId, setAgentId] = useQueryState('agents.id', '');
  // Bookmarks created before the reports were split use "commissions" for movements.
  const tab = requestedTab === 'commissions' ? 'movements' : requestedTab;
  const { data, error, loading } = useApi<{ items: Agent[]; total: number }>(
    `/agents?page=${page}&search=${encodeURIComponent(search)}`,
    revision + externalRevision,
  );
  return (
    <>
      <div className="page-heading">
        <div>
          <h1>סוכנים ושיתופי פעולה</h1>
          <p>מגדירים הסכם, משייכים ערבויות ומחשבים עמלה לתקופה.</p>
        </div>
        {['admin', 'manager'].includes(user.role) && (
          <button className="button primary" onClick={() => setEditing('new')}>
            סוכן חדש
          </button>
        )}
      </div>
      <div className="tabs">
        <button
          className={tab === 'referrals' ? 'active' : ''}
          onClick={() => {
            setAgentId('');
            setTab('referrals');
          }}
        >
          עסקאות משויכות ואישורים
        </button>
        <button className={tab === 'agents' ? 'active' : ''} onClick={() => setTab('agents')}>
          סוכנים והסכמים
        </button>
        <button
          className={tab === 'settlements' ? 'active' : ''}
          onClick={() => setTab('settlements')}
        >
          חישוב התחשבנות
        </button>
        <button className={tab === 'movements' ? 'active' : ''} onClick={() => setTab('movements')}>
          תנועות ותשלומים
        </button>
      </div>
      {['referrals', 'movements'].includes(tab) && agentId && (
        <div className="filter-toolbar">
          <span>סוכן: {data?.items.find((a) => a.id === agentId)?.name ?? 'הסוכן שנבחר'}</span>
          <button
            className="button secondary"
            onClick={() =>
              updateView({
                'agents.id': '',
                'referrals.page': 1,
                'commissions.page': 1,
              })
            }
          >
            כל הסוכנים
          </button>
        </div>
      )}
      {tab === 'referrals' ? (
        <ReferralList
          key={agentId}
          agentId={agentId}
          onSelect={onSelect}
          revision={externalRevision}
        />
      ) : tab === 'agents' ? (
        <section className="panel">
          <div className="filter-toolbar">
            <input
              aria-label="חיפוש סוכנים"
              placeholder="שם סוכן או מספר מזהה…"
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
                      {['סוכן / מזהה', 'פרטי קשר', 'הסכם', 'ראשונה / חידוש', 'מצב', 'פעולות'].map(
                        (t) => (
                          <th key={t}>{t}</th>
                        ),
                      )}
                    </tr>
                  </thead>
                  <tbody>
                    {data?.items.map((a) => (
                      <tr key={a.id}>
                        <td>
                          {a.name}
                          <small>{a.registration}</small>
                        </td>
                        <td>
                          {a.email}
                          <small>{a.phone}</small>
                        </td>
                        <td>
                          {date(a.startsOn)}
                          {a.endsOn && ` עד ${date(a.endsOn)}`}
                          <small>
                            {a.agreementUrl && (
                              <ResourceReference
                                reference={a.agreementUrl}
                                record={{ kind: 'agent', id: a.id }}
                              >
                                פתיחת הסכם
                              </ResourceReference>
                            )}
                          </small>
                        </td>
                        <td>
                          {a.initialRateBps / 100}% / {a.renewalRateBps / 100}%
                          <small>חידוש עד {a.renewalMonths} חודשים מהנפקה ראשונה</small>
                        </td>
                        <td>{a.active ? 'פעיל' : 'לא פעיל'}</td>
                        <td>
                          <button
                            className="button secondary"
                            onClick={() => {
                              setAgentId(a.id);
                              setTab('referrals');
                            }}
                          >
                            עסקאות
                          </button>
                          {['admin', 'manager'].includes(user.role) && (
                            <button className="button secondary" onClick={() => setEditing(a)}>
                              עריכת הסכם
                            </button>
                          )}
                          <button
                            className="button secondary"
                            onClick={() =>
                              updateView({
                                'agents.id': a.id,
                                'agents.tab': 'settlements',
                                'settlement.method': a.settlementMethod,
                                'settlement.page': 1,
                              })
                            }
                          >
                            חישוב התחשבנות
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {!data?.items.length && (
                <Empty text="לא נמצאו סוכנים. אפשר להקים סוכן ולקשר אותו מלשונית סוכן ועמלות בכרטיס הערבות." />
              )}
              <div className="pagination">
                <button
                  className="button secondary"
                  disabled={page === 1}
                  onClick={() => setPage(page - 1)}
                >
                  הקודם
                </button>
                <span>
                  עמוד {page} · {data?.total ?? 0} סוכנים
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
      ) : tab === 'settlements' ? (
        <AgentSettlementReport
          agentId={agentId}
          onAgent={setAgentId}
          user={user}
          revision={revision + externalRevision}
          onSelect={onSelect}
        />
      ) : (
        <CommissionReport
          key={agentId}
          agentId={agentId}
          user={user}
          onSelect={onSelect}
          externalRevision={externalRevision}
        />
      )}
      {editing && (
        <AgentForm
          agent={editing}
          onClose={() => setEditing(undefined)}
          onSaved={() => {
            setEditing(undefined);
            setRevision((v) => v + 1);
          }}
        />
      )}
    </>
  );
}
function AgentForm({
  agent,
  onClose,
  onSaved,
}: {
  agent: Agent | 'new';
  onClose: () => void;
  onSaved: () => void;
}) {
  const a = agent === 'new' ? undefined : agent,
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    setBusy(true);
    setError('');
    try {
      await api(a ? `/agents/${a.id}` : '/agents', {
        ...Object.fromEntries(f),
        initialRateBps: Math.round(Number(f.get('initialRate')) * 100),
        renewalRateBps: Math.round(Number(f.get('renewalRate')) * 100),
        renewalMonths: Number(f.get('renewalMonths')),
        active: f.get('active') === 'on',
        ...(a ? { version: a.version } : {}),
      });
      onSaved();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal title={a ? 'עריכת סוכן והסכם' : 'סוכן חדש'} onClose={onClose} wide>
      <ModalForm
        onSubmit={submit}
        onCancel={onClose}
        busy={busy}
        error={error}
        submitLabel="שמירת הסכם"
      >
        <p className="form-note">
          ברירות המחדל 7% ו־3.5% מבוססות על הסכם הדוגמה. יש להתאים להסכם של הסוכן. שינוי תנאים יחול
          על שיוכים חדשים; חידוש ממשיך את תנאי ההפניה המקורית.
        </p>
        <div className="form-grid">
          {[
            ['name', 'שם סוכן / חברה', 'text', a?.name],
            ['registration', 'ח.פ. / עוסק / ת.ז.', 'text', a?.registration],
            ['email', 'דואר אלקטרוני', 'email', a?.email],
            ['phone', 'טלפון', 'tel', a?.phone],
            ['agreementUrl', 'קישור או נתיב רשת להסכם', 'text', a?.agreementUrl],
            ['startsOn', 'תחילת הסכם', 'date', a?.startsOn ?? today()],
            ['endsOn', 'סיום הסכם (אם נקבע)', 'date', a?.endsOn],
          ].map(([name, label, type, value]) => (
            <Field key={name} label={label!}>
              <input
                name={name}
                type={type}
                defaultValue={value}
                required={['name', 'registration', 'agreementUrl', 'startsOn'].includes(name!)}
              />
            </Field>
          ))}
          <Field label="עמלה ראשונה %">
            <NumberInput
              name="initialRate"

              min="0"
              max="100"
              step="0.01"
              required
              defaultValue={(a?.initialRateBps ?? 700) / 100}
            />
          </Field>
          <Field label="עמלת חידוש %">
            <NumberInput
              name="renewalRate"

              min="0"
              max="100"
              step="0.01"
              required
              defaultValue={(a?.renewalRateBps ?? 350) / 100}
            />
          </Field>
          <Field label="חלון חידושים בחודשים">
            <NumberInput
              name="renewalMonths"

              min="0"
              max="120"
              step="1"
              required
              defaultValue={a?.renewalMonths ?? 24}
            />
          </Field>
          <Field label="שיטת התחשבנות">
            <SearchableSelect
              label="שיטת התחשבנות"
              name="settlementMethod"
              defaultValue={a?.settlementMethod ?? 'quarterAccrued'}
            >
              {a?.settlementMethod === 'legacy' && (
                <option value="legacy">הסכם קיים · רבעונית מצטברת לפי גבייה</option>
              )}
              {Object.entries(settlementMethods).map(([key, label]) => (
                <option key={key} value={key}>
                  {label}
                </option>
              ))}
            </SearchableSelect>
          </Field>
          <Field label="בסיס לחישוב העמלה">
            <SearchableSelect
              label="בסיס לחישוב העמלה"
              name="settlementBasis"
              defaultValue={a?.settlementBasis ?? 'collected'}
            >
              <option value="collected">עמלת הערבות שנגבתה בפועל, לפני מע״מ</option>
              <option value="principal">קרן הערבות בעת ההנפקה</option>
            </SearchableSelect>
          </Field>
          <Field label="הערות להסכם">
            <textarea name="notes" defaultValue={a?.notes} />
          </Field>
          {a && (
            <Field label="נימוק שינוי *">
              <textarea name="reason" required minLength={3} />
            </Field>
          )}
        </div>
        <label className="check-option">
          <input type="checkbox" name="active" defaultChecked={a ? Boolean(a.active) : true} />
          פעיל להפניות חדשות
        </label>
      </ModalForm>
    </Modal>
  );
}
function CommissionReport({
  agentId,
  user,
  onSelect,
  externalRevision,
}: {
  agentId: string;
  user: User;
  onSelect: (id: string) => void;
  externalRevision: number;
}) {
  const [quarterInput, setQuarterInput] = useQueryState('commissions.quarter', ''),
    [quarterField, setQuarterField] = useQueryState<CommissionQuarterField>(
      'commissions.quarterField',
      'collected',
      commissionQuarterFields,
    ),
    [exporting, setExporting] = useState(false),
    [exportError, setExportError] = useState(''),
    [unpaid, setUnpaid] = useQueryState('commissions.unpaid', false),
    [page, setPage] = useQueryState('commissions.page', 1),
    [revision, setRevision] = useState(0);
  const quarter = quarterInput.trim().replace(/^(Q[1-4])-(\d{4})$/, '$2-$1');
  const validQuarter = !quarter || /^\d{4}-Q[1-4]$/.test(quarter);
  const query =
    '/commissions?' +
    new URLSearchParams({ agentId, quarter, quarterField, unpaid: String(unpaid) });
  const quarterParts = /^(20\d{2})-Q([1-4])$/.exec(quarter);
  const quarterStartMonths = ['01', '04', '07', '10'];
  const settlementMonth = quarterParts
    ? `${quarterParts[1]}-${quarterStartMonths[Number(quarterParts[2]) - 1]}`
    : null;
  const { data, error, loading } = useApi<{
    items: CommissionEntry[];
    summary: { total: number; commissionMinor: number; totalMinor: number; unpaidMinor: number };
  }>(validQuarter ? query + '&page=' + page : null, revision + externalRevision);
  return (
    <section className="panel">
      <div className="filter-toolbar">
        <Field label="סינון רבעון לפי">
          <SearchableSelect
            label="סינון רבעון לפי"
            value={quarterField}
            onValueChange={(selection) => {
              setQuarterField(selection as CommissionQuarterField);
              setPage(1);
            }}
          >
            <option value="collected">מועד גבייה בפועל</option>
            <option value="due">מועד תשלום צפוי לסוכן</option>
          </SearchableSelect>
        </Field>
        <Field label="רבעון (למשל 2027-Q1)">
          <input
            dir="ltr"
            placeholder="כל הרבעונים"
            value={quarterInput}
            onChange={(e) => {
              const value = e.target.value.toUpperCase();
              setQuarterInput(value);
              setPage(1);
            }}
          />
          {!validQuarter && <small>יש להשלים שנה ורבעון, למשל 2026-Q4.</small>}
        </Field>
        <label className="check-option">
          <input
            type="checkbox"
            checked={unpaid}
            onChange={(e) => {
              setUnpaid(e.target.checked);
              setPage(1);
            }}
          />
          טרם שולם / קוזז
        </label>
        {can(user.role, 'export') && (
          <button
            type="button"
            className="button secondary"
            disabled={exporting || loading || !!error || !validQuarter || !data}
            onClick={async () => {
              setExporting(true);
              setExportError('');
              try {
                const report = await api<{ items: CommissionEntry[] }>(query + '&export=true');
                const { exportCommissions } = await import('../lib/export');
                await exportCommissions(report.items);
              } catch (e) {
                setExportError((e as Error).message);
              } finally {
                setExporting(false);
              }
            }}
          >
            {exporting ? 'מכין קובץ…' : 'ייצוא תנועות Excel'}
          </button>
        )}
      </div>
      <div className="inline-actions">
        <p className="form-note">
          {quarterField === 'due'
            ? 'מוצגות תנועות שתועדו לפי מועד התשלום הצפוי לסוכן.'
            : 'מוצגות תנועות לפי מועד הגבייה מהלקוח. לתשלומים שצפויים ברבעון הבא, בחרו מועד תשלום צפוי לסוכן.'}
        </p>
        {settlementMonth && (
          <button
            type="button"
            className="button secondary"
            onClick={() =>
              updateView({
                'agents.tab': 'settlements',
                'settlement.month': settlementMonth,
                'settlement.method': 'quarterAccrued',
                'settlement.page': 1,
              })
            }
          >
            חישוב עמלה לרבעון שנבחר
          </button>
        )}
      </div>
      <ErrorBox message={error || exportError} />
      {loading ? (
        <Loading />
      ) : (
        validQuarter &&
        data && (
          <>
            <dl className="portfolio-ledger">
              <div>
                <dt>עמלה לפני מע״מ</dt>
                <dd>{money(data.summary.commissionMinor)}</dd>
              </div>
              <div>
                <dt>כולל מע״מ</dt>
                <dd>{money(data.summary.totalMinor)}</dd>
              </div>
              <div>
                <dt>יתרה להתחשבנות</dt>
                <dd>{money(data.summary.unpaidMinor)}</dd>
              </div>
            </dl>
            <CommissionTable
              entries={data.items}
              user={user}
              onSelect={onSelect}
              onChanged={() => setRevision((v) => v + 1)}
            />
            <div className="pagination">
              <button
                className="button secondary"
                disabled={page === 1}
                onClick={() => setPage(page - 1)}
              >
                הקודם
              </button>
              <span>
                {data.summary.total} תנועות · עמוד {page}
              </span>
              <button
                className="button secondary"
                disabled={page * 50 >= data.summary.total}
                onClick={() => setPage(page + 1)}
              >
                הבא
              </button>
            </div>
          </>
        )
      )}
    </section>
  );
}

function ReferralList({
  agentId,
  onSelect,
  revision,
}: {
  agentId: string;
  onSelect: (id: string) => void;
  revision: number;
}) {
  const [page, setPage] = useQueryState('referrals.page', 1);
  const { data, error, loading } = useApi<{ items: Referral[]; total: number }>(
    `/referrals?agentId=${agentId}&page=${page}`,
    revision,
  );
  return (
    <section className="panel">
      <ErrorBox message={error} />
      {loading ? (
        <Loading />
      ) : (
        <>
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  {['ערבות', 'סוכן', 'לקוח / מוטב', 'סוג', 'שיעור', 'בדיקה'].map((t) => (
                    <th key={t}>{t}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {data?.items.map((r) => (
                  <tr key={r.id}>
                    <td>
                      <button className="row-link" onClick={() => onSelect(r.requestId)}>
                        {r.number ?? 'בקשת ערבות'}
                      </button>
                    </td>
                    <td>{r.terms.name}</td>
                    <td>
                      {r.companyName}
                      <small>{r.beneficiaryName}</small>
                    </td>
                    <td>{r.kind === 'initial' ? 'ראשונה' : 'חידוש'}</td>
                    <td>{r.rateBps / 100}%</td>
                    <td>
                      {r.status === 'pending'
                        ? 'ממתין לאישור'
                        : r.status === 'approved'
                          ? 'מאושר'
                          : 'נדחה'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {!data?.items.length && <Empty text="אין עסקאות משויכות" />}
          <div className="pagination">
            <button
              className="button secondary"
              disabled={page === 1}
              onClick={() => setPage(page - 1)}
            >
              הקודם
            </button>
            <span>
              עמוד {page} · {data?.total ?? 0} שיוכים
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
