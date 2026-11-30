import { SearchableSelect } from '../components/SearchableSelect';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { useQueryState } from '../lib/query-state';
import {
  Search,
  LayoutGrid,
  List,
  ArrowUpLeft,
  ChevronLeft,
  ChevronRight,
  Download,
  Plus,
} from 'lucide-react';
import { statuses, guaranteeTypes, can, type Bootstrap, type Guarantee } from '../../shared/domain';
import { useApi, api } from '../lib/api';
import { date, money, requestNumber } from '../lib/format';
import { Badge, ErrorBox, Loading, Progress, Empty } from '../components/ui';
import { GuaranteeTable } from '../components/GuaranteeTable';

const narrowLayout = '(max-width: 760px)';
function subscribeToLayout(listener: () => void) {
  const media = window.matchMedia(narrowLayout);
  media.addEventListener('change', listener);
  return () => media.removeEventListener('change', listener);
}

export function Guarantees({
  bootstrap,
  revision,
  onSelect,
  onNew,
  pipeline = false,
  initialSearch = '',
  initialFacility = '',
  initialStatus,
  queryPrefix = 'g',
  issuedOnly = false,
  allowNew = true,
}: {
  bootstrap: Bootstrap;
  revision: number;
  onSelect: (id: string) => void;
  onNew?: () => void;
  pipeline?: boolean;
  initialSearch?: string;
  initialFacility?: string;
  initialStatus?: string;
  queryPrefix?: string;
  issuedOnly?: boolean;
  allowNew?: boolean;
}) {
  const [search, setSearch] = useQueryState(`${queryPrefix}.search`, initialSearch);
  const [debounced, setDebounced] = useState(search);
  const [status, setStatus] = useQueryState(
    `${queryPrefix}.status`,
    initialStatus ?? (pipeline ? 'pipeline' : 'active'),
    ['', 'pipeline', ...Object.keys(statuses)],
  );
  const [facility, setFacility] = useQueryState(`${queryPrefix}.facility`, initialFacility);
  const [type, setType] = useQueryState(`${queryPrefix}.type`, '', [
    '',
    ...Object.keys(guaranteeTypes),
  ]);
  const [page, setPage] = useQueryState(`${queryPrefix}.page`, 1);
  const narrow = useSyncExternalStore(
    subscribeToLayout,
    () => window.matchMedia(narrowLayout).matches,
  );
  const [view, setView] = useQueryState<'list' | 'grid'>(
    `${queryPrefix}.view`,
    narrow ? 'grid' : 'list',
    ['list', 'grid'],
  );
  const [exporting, setExporting] = useState(false);
  const [exportFormat, setExportFormat] = useState('tracking');
  const [exportError, setExportError] = useState('');
  const [advanced, setAdvanced] = useQueryState(`${queryPrefix}.advanced`, false),
    [filters, setFilters] = useQueryState<Record<string, string>>(`${queryPrefix}.filters`, {});
  function filter(key: string, value: string) {
    setFilters((x) => ({ ...x, [key]: value }));
    setPage(1);
  }
  useEffect(() => {
    const t = setTimeout(() => {
      setDebounced(search);
    }, 250);
    return () => clearTimeout(t);
  }, [search]);
  const query = new URLSearchParams({
    ...filters,
    search: debounced,
    status,
    facilityId: facility,
    type,
    page: String(page),
    ...(issuedOnly ? { issuedOnly: 'true', fronterMode: 'external' } : {}),
  });
  const { data, loading, error } = useApi<{ items: Guarantee[]; total: number; pageSize: number }>(
    `/guarantees?${query}`,
    revision,
  );
  async function exportExcel() {
    setExporting(true);
    setExportError('');
    try {
      if (exportFormat === 'tracking') {
        const data = await api<{ rows: (string | number | null)[][]; asOf: string }>(
          `/tracking-export?${query}`,
        );
        const { exportTracking } = await import('../lib/export');
        await exportTracking(data);
      } else {
        const rows = await api<Guarantee[]>(`/export?${query}`);
        const { exportGuarantees } = await import('../lib/export');
        await exportGuarantees(rows);
      }
    } catch (e) {
      setExportError((e as Error).message);
    } finally {
      setExporting(false);
    }
  }
  return (
    <>
      <div className="page-heading">
        <div>
          <h1>
            {issuedOnly
              ? 'ערבויות שהונפקו באמצעות פרונטר'
              : pipeline
                ? 'בקשות בתהליך'
                : 'כל הערבויות'}
          </h1>
          {pipeline && <p>כל בקשה, השלב שלה והפעולה הבאה.</p>}
        </div>
        <div className="button-group">
          {allowNew && onNew && can(bootstrap.user.role, 'write') && (
            <button className="button primary" onClick={onNew}>
              <Plus size={18} />
              בקשה חדשה
            </button>
          )}
          {can(bootstrap.user.role, 'export') && (
            <>
              <button className="button secondary" disabled={exporting} onClick={exportExcel}>
                <Download size={17} />
                {exporting ? 'מכין קובץ…' : 'ייצוא Excel'}
              </button>
              <SearchableSelect
                label="פורמט ייצוא Excel"
                value={exportFormat}
                onValueChange={(selection) => setExportFormat(selection)}
              >
                <option value="tracking">טבלת המעקב הקיימת</option>
                <option value="system">נתוני המערכת</option>
              </SearchableSelect>
            </>
          )}
        </div>
      </div>
      <ErrorBox message={exportError} />
      <section className="panel">
        <div className="filter-toolbar">
          <label className="search-field">
            <Search size={17} />
            <input
              aria-label="חיפוש ערבויות"
              placeholder="מספר ערבות, חברה או מוטב…"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
            />
          </label>
          <SearchableSelect
            label="סינון סטטוס"
            value={status}
            onValueChange={(selection) => {
              setStatus(selection);
              setPage(1);
            }}
          >
            <option value="">כל הסטטוסים</option>
            <option value="pipeline">כל הבקשות בתהליך</option>
            {Object.entries(statuses).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </SearchableSelect>
          <SearchableSelect
            label="סינון מסגרת"

            value={facility}
            onValueChange={(nextValue) => {
              setFacility(nextValue);
              setPage(1);
            }}
          >
            <option value="">כל המסגרות</option>
            {bootstrap.facilities.map((f) => (
              <option key={f.id} value={f.id}>
                {f.name}
              </option>
            ))}
          </SearchableSelect>
          <SearchableSelect
            label="סינון סוג"
            value={type}
            onValueChange={(selection) => {
              setType(selection);
              setPage(1);
            }}
          >
            <option value="">כל הסוגים</option>
            {Object.entries(guaranteeTypes).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </SearchableSelect>
          <button
            className="button secondary"
            aria-expanded={advanced}
            onClick={() => setAdvanced(!advanced)}
          >
            סינון מתקדם
          </button>
          <div className="segmented">
            <button
              aria-label="תצוגת רשימה"
              aria-pressed={view === 'list'}
              className={view === 'list' ? 'selected' : ''}
              onClick={() => setView('list')}
            >
              <List size={18} />
            </button>
            <button
              aria-label="תצוגת כרטיסים"
              aria-pressed={view === 'grid'}
              className={view === 'grid' ? 'selected' : ''}
              onClick={() => setView('grid')}
            >
              <LayoutGrid size={18} />
            </button>
          </div>
        </div>
        {advanced && (
          <div className="advanced-filters form-grid">
            {(
              [
                [
                  'companyId',
                  'חברה',
                  bootstrap.companies.map((c) => [c.id, c.name, c.registration]),
                ],
                [
                  'groupName',
                  'קבוצה',
                  [...new Set(bootstrap.companies.map((c) => c.groupName))].map((x) => [x, x]),
                ],
                [
                  'industry',
                  'ענף',
                  [...new Set(bootstrap.companies.map((c) => c.industry))].map((x) => [x, x]),
                ],
                [
                  'beneficiaryId',
                  'מוטב',
                  bootstrap.beneficiaries.map((b) => [b.id, b.name, b.registration]),
                ],
                [
                  'beneficiaryKind',
                  'סוג מוטב',
                  [
                    ['private', 'פרטי'],
                    ['government', 'ממשלתי'],
                    ['other', 'אחר'],
                  ],
                ],
                ['fronterId', 'פרונטר', bootstrap.fronters.map((f) => [f.id, f.name])],
                ['currency', 'מטבע', [['ILS', 'שקל']]],
              ] as [string, string, string[][]][]
            ).map(([key, label, options]) => (
              <label key={key}>
                {label}
                <SearchableSelect
                  label={label}
                  value={filters[key] ?? ''}
                  onValueChange={(nextValue) => filter(key, nextValue)}
                >
                  <option value="">הכל</option>
                  {options.map(([v, l, keywords]) => (
                    <option key={v} value={v} data-search={keywords}>
                      {l}
                    </option>
                  ))}
                </SearchableSelect>
              </label>
            ))}
            {[
              ['amountFrom', 'מסכום ₪', 'number'],
              ['amountTo', 'עד סכום ₪', 'number'],
              ['startsFrom', 'תחילת תוקף מ־', 'date'],
              ['startsTo', 'תחילת תוקף עד', 'date'],
              ['endsFrom', 'סיום תוקף מ־', 'date'],
              ['endsTo', 'סיום תוקף עד', 'date'],
            ].map(([key, label, type]) => (
              <label key={key}>
                {label}
                <input
                  type={type}
                  min={type === 'number' ? 0 : undefined}
                  value={filters[key] ?? ''}
                  onChange={(e) => filter(key, e.target.value)}
                />
              </label>
            ))}
            <button
              className="button secondary"
              onClick={() => {
                setFilters({});
                setPage(1);
              }}
            >
              ניקוי סינון מתקדם
            </button>
          </div>
        )}
        <ErrorBox message={error} />
        {loading ? (
          <Loading />
        ) : (
          data &&
          (view === 'list' ? (
            <GuaranteeTable items={data.items} onSelect={onSelect} />
          ) : (
            <div className="guarantee-grid">
              {!data.items.length && <Empty />}
              {data.items.map((g) => (
                <button className="guarantee-card" key={g.id} onClick={() => onSelect(g.id)}>
                  <div className="card-top">
                    <span>{g.number ?? `בקשה ${requestNumber(g.id)}`}</span>
                    {!!g.paymentDeferred && (
                      <small className="payment-warning">טרם תועד תשלום</small>
                    )}
                    <Badge status={g.status} />
                  </div>
                  <h3>{g.companyName}</h3>
                  <p>
                    {guaranteeTypes[g.type]} · {g.beneficiaryName}
                  </p>
                  <strong className="card-amount">{money(g.principalMinor)}</strong>
                  {g.indexedMinor !== g.principalMinor && (
                    <p className="card-indexed">
                      משוערך <bdi>{money(g.indexedMinor)}</bdi>
                    </p>
                  )}
                  <div className="card-date">
                    בתוקף עד {date(g.endsOn)}
                    <ArrowUpLeft size={18} />
                  </div>
                  <Progress status={g.status} />
                </button>
              ))}
            </div>
          ))
        )}
        <div className="pagination">
          <span>
            {data?.total ?? 0} ערבויות{' '}
            {data
              ? `· עמוד ${page} מתוך ${Math.max(1, Math.ceil(data.total / data.pageSize))}`
              : ''}
          </span>
          <div>
            <button
              className="icon-button"
              aria-label="עמוד קודם"
              disabled={page === 1 || loading}
              onClick={() => setPage(page - 1)}
            >
              <ChevronRight size={18} />
            </button>
            <button
              className="icon-button"
              aria-label="עמוד הבא"
              disabled={!data || page * data.pageSize >= data.total || loading}
              onClick={() => setPage(page + 1)}
            >
              <ChevronLeft size={18} />
            </button>
          </div>
        </div>
      </section>
    </>
  );
}
