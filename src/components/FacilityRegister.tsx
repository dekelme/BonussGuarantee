import { SearchableSelect } from './SearchableSelect';
import { NumberInput } from './NumberInput';
import {
  facilityStatuses,
  facilityStatusFilterSchema,
  effectiveFacilityStatus,
} from '../../shared/facility-status';
import { useState } from 'react';
import { can, type Facility, type User } from '../../shared/domain';
import {
  actualUtilization,
  committedUtilization,
  utilizationLevel,
} from '../../shared/facility-view';
import { useQueryState } from '../lib/query-state';
import { api, useApi } from '../lib/api';
import { date, money, percent } from '../lib/format';
import { Empty, ErrorBox, Loading } from './ui';

/** One register and export contract for the facility page and utilization report. */
export function FacilityRegister({
  user,
  revision = 0,
  onOpen,
}: {
  user: User;
  revision?: number;
  onOpen?: (id: string) => void;
}) {
  const [search, setSearch] = useQueryState('facilities.search', '');
  const [status, setStatus] = useQueryState(
    'facilities.status',
    '',
    facilityStatusFilterSchema.options,
  );
  const [risk, setRisk] = useQueryState('facilities.risk', '', ['', 'normal', 'warning', 'danger']);
  const [sort, setSort] = useQueryState('facilities.sort', 'name', [
    'name',
    'available',
    'actual',
    'committed',
    'expiry',
  ]);
  const [direction, setDirection] = useQueryState('facilities.direction', 'asc', ['asc', 'desc']);
  const [warning, setWarning] = useQueryState('facilities.warning', '85');
  const [danger, setDanger] = useQueryState('facilities.danger', '95');
  const [page, setPage] = useQueryState('facilities.page', 1);
  const [exporting, setExporting] = useState(false),
    [exportError, setExportError] = useState('');
  const params = new URLSearchParams({
    search,
    status,
    risk,
    sort,
    direction,
    warning,
    danger,
    page: String(page),
  });
  const { data, loading, error } = useApi<{ items: Facility[]; total: number; pageSize: number }>(
    `/facilities?${params}`,
    revision,
  );
  async function exportRows() {
    setExporting(true);
    setExportError('');
    try {
      const result = await api<{ items: Facility[] }>(`/facilities?${params}&export=true`);
      await (await import('../lib/export')).exportFacilities(result.items);
    } catch (e) {
      setExportError((e as Error).message);
    } finally {
      setExporting(false);
    }
  }
  function change(set: (value: string) => void, value: string) {
    set(value);
    setPage(1);
  }
  return (
    <>
      <div className="filter-toolbar">
        <input
          aria-label="חיפוש מסגרות"
          placeholder="מסגרת, חברה, קבוצה או ח.פ.…"
          value={search}
          onChange={(e) => change(setSearch, e.target.value)}
        />
        <SearchableSelect
          label="מצב מסגרת"
          value={status}
          onValueChange={(selection) => change(setStatus, selection)}
        >
          {Object.entries({ '': 'כל המצבים', ...facilityStatuses }).map(([v, l]) => (
            <option key={v} value={v}>
              {l}
            </option>
          ))}
        </SearchableSelect>
        <SearchableSelect
          label="רמת ניצול"
          value={risk}
          onValueChange={(selection) => change(setRisk, selection)}
        >
          {Object.entries({
            '': 'כל רמות הניצול',
            normal: 'רגיל',
            warning: 'אזהרה',
            danger: 'קריטי',
          }).map(([v, l]) => (
            <option key={v} value={v}>
              {l}
            </option>
          ))}
        </SearchableSelect>
        <SearchableSelect
          label="מיון מסגרות"
          value={sort}
          onValueChange={(selection) => change(setSort, selection)}
        >
          {Object.entries({
            name: 'שם מסגרת',
            available: 'קפסיטי פנוי',
            actual: 'ניצול בפועל',
            committed: 'ניצול מחויב',
            expiry: 'תוקף',
          }).map(([v, l]) => (
            <option key={v} value={v}>
              {l}
            </option>
          ))}
        </SearchableSelect>
        <SearchableSelect
          label="כיוון מיון"
          value={direction}
          onValueChange={(selection) => change(setDirection, selection)}
        >
          <option value="asc">עולה</option>
          <option value="desc">יורד</option>
        </SearchableSelect>
        {can(user.role, 'export') && (
          <button className="button secondary" disabled={exporting} onClick={exportRows}>
            {exporting ? 'מייצא…' : 'ייצוא מסגרות'}
          </button>
        )}
      </div>
      <div className="utilization-thresholds">
        <label>
          סף אזהרה %{' '}
          <NumberInput
            min="1"
            max="100"
            value={warning}
            onChange={(e) => change(setWarning, e.target.value)}
          />
        </label>
        <label>
          סף קריטי %{' '}
          <NumberInput
            min={warning}
            max="100"
            value={danger}
            onChange={(e) => change(setDanger, e.target.value)}
          />
        </label>
        <small>ספי הצבע בתצוגה נשמרים בקישור.</small>
      </div>
      <ErrorBox message={error || exportError} />
      {loading ? (
        <Loading />
      ) : (
        !error && (
          <section className="panel table-scroll">
            <table>
              <thead>
                <tr>
                  {[
                    'מסגרת / חברה וקבוצה',
                    'מצב',
                    'מאושר',
                    'פעיל',
                    'בתהליך',
                    'פנוי',
                    'ניצול בפועל',
                    'ניצול מחויב',
                    'תוקף',
                  ].map((x) => (
                    <th key={x}>{x}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {data?.items.map((f) => (
                  <tr key={f.id}>
                    <td>
                      {onOpen ? (
                        <button className="row-link" onClick={() => onOpen(f.id)}>
                          {f.name}
                          <span>
                            {f.companyName} · {f.companyGroup}
                          </span>
                        </button>
                      ) : (
                        <>
                          {f.name}
                          <small>
                            {f.companyName} · {f.companyGroup}
                          </small>
                        </>
                      )}
                    </td>
                    <td>
                      {facilityStatuses[effectiveFacilityStatus(f)]}
                      {!!f.claimHold && <small className="payment-warning">מוקפאת עקב חילוט</small>}
                    </td>
                    <td>{money(f.limitMinor)}</td>
                    <td>{money(f.activeMinor)}</td>
                    <td>{money(f.reservedMinor)}</td>
                    <td>{money(f.availableMinor)}</td>
                    <td>{percent(actualUtilization(f))}</td>
                    <td>
                      <span
                        className={`utilization-level ${utilizationLevel(f, Number(warning), Number(danger))}`}
                      >
                        {percent(committedUtilization(f))} ·{' '}
                        {
                          { normal: 'רגיל', warning: 'אזהרה', danger: 'קריטי' }[
                            utilizationLevel(f, Number(warning), Number(danger))
                          ]
                        }
                      </span>
                      <div className="capacity-bar">
                        <i style={{ width: percent(Math.min(1, actualUtilization(f))) }} />
                        <i
                          className="reserved"
                          style={{ width: percent(Math.min(1, f.reservedMinor / f.limitMinor)) }}
                        />
                      </div>
                    </td>
                    <td>{date(f.expiresOn)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!data?.items.length && <Empty />}
          </section>
        )
      )}
      <div className="pagination">
        <button
          className="button secondary"
          disabled={page === 1 || loading}
          onClick={() => setPage(page - 1)}
        >
          הקודם
        </button>
        <span>
          {data?.total ?? 0} מסגרות · עמוד {page}
        </span>
        <button
          className="button secondary"
          disabled={loading || page * 20 >= (data?.total ?? 0)}
          onClick={() => setPage(page + 1)}
        >
          הבא
        </button>
      </div>
    </>
  );
}
