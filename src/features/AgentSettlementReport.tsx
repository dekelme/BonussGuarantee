import { SearchableSelect } from '../components/SearchableSelect';
import { useState } from 'react';
import { settlementMethods, type SettlementMethod } from '../../shared/agents';
import { settlementPeriod, type AgentSettlement } from '../../shared/agent-settlements';
import { can, today, type User } from '../../shared/domain';
import { api, useApi } from '../lib/api';
import { updateView, useQueryState } from '../lib/query-state';
import { date, money } from '../lib/format';
import { Empty, ErrorBox, Field, Loading } from '../components/ui';

type Report = {
  items: AgentSettlement[];
  period: ReturnType<typeof settlementPeriod>;
  total: number;
  periodMinor: number;
};
export function AgentSettlementReport({
  agentId,
  onAgent,
  user,
  revision,
  onSelect,
}: {
  agentId: string;
  onAgent: (id: string) => void;
  user: User;
  revision: number;
  onSelect: (id: string) => void;
}) {
  const [month] = useQueryState('settlement.month', today().slice(0, 7));
  const [method, setMethod] = useQueryState<SettlementMethod>(
    'settlement.method',
    'quarterAccrued',
    Object.keys(settlementMethods) as SettlementMethod[],
  );
  const [page, setPage] = useQueryState('settlement.page', 1);
  const [exporting, setExporting] = useState(false);
  const [failure, setFailure] = useState('');
  const validMonth = /^20\d{2}-(0[1-9]|1[0-2])$/.test(month);
  const query = '/agent-settlements?' + new URLSearchParams({ month, method, agentId });
  const { data, error, loading } = useApi<Report>(
    validMonth ? query + '&page=' + page : null,
    revision,
  );
  const agents = useApi<{ id: string; name: string; registration: string }[]>(
    '/agents/options',
    revision,
  );
  const projected = !!data && data.period.endsOn > today();
  return (
    <section className="panel">
      <div className="filter-toolbar">
        <Field label="שם הסוכן">
          <SearchableSelect
            label="שם הסוכן"
            value={agentId}
            onValueChange={(nextValue) => {
              onAgent(nextValue);
              setPage(1);
            }}
          >
            <option value="">כל הסוכנים</option>
            {agents.data?.map((agent) => (
              <option key={agent.id} value={agent.id} data-search={agent.registration}>
                {agent.name}
              </option>
            ))}
          </SearchableSelect>
        </Field>
        <Field label="שיטת התחשבנות">
          <SearchableSelect
            label="שיטת התחשבנות"
            value={method}
            onValueChange={(selection) => {
              setMethod(selection as SettlementMethod);
              setPage(1);
            }}
          >
            {Object.entries(settlementMethods).map(([key, label]) => (
              <option key={key} value={key}>
                {label}
              </option>
            ))}
          </SearchableSelect>
        </Field>
        <Field label="חודש בחתך המבוקש">
          <input
            type="month"
            min="2000-01"
            max="2099-12"
            value={month}
            onChange={(e) =>
              updateView({ 'settlement.month': e.target.value, 'settlement.page': 1 })
            }
          />
        </Field>
        {can(user.role, 'export') && (
          <button
            type="button"
            className="button secondary"
            disabled={!validMonth || !data || !!error || loading || exporting}
            onClick={async () => {
              setExporting(true);
              setFailure('');
              try {
                const report = await api<Report>(query + '&export=true');
                const { exportSettlements } = await import('../lib/export');
                await exportSettlements(
                  report.items,
                  report.period.endsOn,
                  report.period.endsOn > today(),
                );
              } catch (e) {
                setFailure((e as Error).message);
              } finally {
                setExporting(false);
              }
            }}
          >
            {exporting ? 'מכין קובץ…' : 'ייצוא תחשיב Excel'}
          </button>
        )}
      </div>
      <ErrorBox message={error || agents.error || failure} />
      {!validMonth ? (
        <Empty text="יש לבחור חודש לחישוב ההתחשבנות." />
      ) : loading ? (
        <Loading />
      ) : (
        data && (
          <>
            {projected && (
              <p className="form-note">
                אומדן לתקופה שטרם הסתיימה, לפי ערבויות שהונפקו. בהסכמים המבוססים על גבייה, האומדן
                מבוסס על גבייה שתועדה עד כה. מועדי תשלום לתנועות מתועדות מופיעים בתנועות ותשלומים.
              </p>
            )}
            <dl className="portfolio-ledger">
              <div>
                <dt>תקופת ההתחשבנות</dt>
                <dd>
                  {date(data.period.startsOn)} עד {date(data.period.endsOn)}
                </dd>
              </div>
              <div>
                <dt>{projected ? 'אומדן עמלה לתקופה לפני מע״מ' : 'עמלה לתקופה לפני מע״מ'}</dt>
                <dd>{money(data.periodMinor)}</dd>
              </div>
            </dl>
            {data.total === 0 ? (
              <Empty text="אין ערבויות שמשויכות לסוכן נכון לחתך המבוקש" />
            ) : (
              <>
                <div className="table-scroll">
                  <table>
                    <thead>
                      <tr>
                        {[
                          'ערבות וסוכן',
                          'בסיס לפי ההסכם',
                          'עמלה מלאה',
                          'חישוב מצטבר',
                          'עמלה לתקופה',
                        ].map((label) => (
                          <th key={label}>{label}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {data.items.map((entry) => (
                        <tr key={entry.requestId + entry.agentName}>
                          <td>
                            <button
                              type="button"
                              className="button secondary"
                              onClick={() => onSelect(entry.requestId)}
                            >
                              {entry.number}
                            </button>
                            <small>
                              {entry.agentName} · {entry.companyName}
                            </small>
                            <small>הונפקה {date(entry.input.issuedOn)}</small>
                          </td>
                          <td>
                            {money(entry.input.baseAtEndMinor)}
                            <small>
                              {entry.basis === 'principal'
                                ? 'קרן הערבות בהנפקה'
                                : 'גבייה בפועל, נטו'}
                            </small>
                          </td>
                          <td>
                            {money(entry.calculation.fullMinor)}
                            <small>{entry.input.rateBps / 100}% מהבסיס</small>
                          </td>
                          <td>
                            {method === 'quarterFull' ? (
                              'מלוא העמלה'
                            ) : (
                              <>
                                {entry.calculation.monthsAtEnd.toLocaleString('he-IL', {
                                  maximumFractionDigits: 2,
                                })}{' '}
                                מתוך{' '}
                                {entry.calculation.termMonths.toLocaleString('he-IL', {
                                  maximumFractionDigits: 2,
                                })}{' '}
                                חודשים
                                <small>
                                  {money(entry.calculation.toDateMinor)} עד סוף התקופה, פחות{' '}
                                  {money(entry.calculation.beforeMinor)} מתקופות קודמות
                                </small>
                              </>
                            )}
                          </td>
                          <td>
                            <strong>{money(entry.calculation.periodMinor)}</strong>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <div className="pagination">
                  <button
                    className="button secondary"
                    disabled={page === 1}
                    onClick={() => setPage(page - 1)}
                  >
                    הקודם
                  </button>
                  <span>
                    {data.total} ערבויות · עמוד {page}
                  </span>
                  <button
                    className="button secondary"
                    disabled={page * 50 >= data.total}
                    onClick={() => setPage(page + 1)}
                  >
                    הבא
                  </button>
                </div>
              </>
            )}
          </>
        )
      )}
    </section>
  );
}
