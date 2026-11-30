import { useQueryState } from '../lib/query-state';
import { useState } from 'react';
import { Plus, Search, Building2, Landmark } from 'lucide-react';
import { can, type Bootstrap, type Company, type Beneficiary } from '../../shared/domain';
import { DirectoryEditor } from '../features/DirectoryEditor';
import { money } from '../lib/format';
import { DonutChart } from '../components/Charts';
import { useApi } from '../lib/api';
import { Empty } from '../components/ui';
import { matchesSearchText, searchTerms } from '../lib/search-text';
export function Directories({
  kind,
  bootstrap,
  onNew,
  onChanged,
  revision,
}: {
  kind: 'companies' | 'beneficiaries';
  bootstrap: Bootstrap;
  onNew: () => void;
  onChanged: () => void;
  revision: number;
}) {
  const totals = useApi<{ id: string; name: string; value: number }[]>(
    kind === 'beneficiaries' ? '/analytics/beneficiaries' : null,
    revision,
  );
  const [search, setSearch] = useQueryState(`${kind}.search`, '');
  const [editing, setEditing] = useState<Company | Beneficiary>();
  const terms = searchTerms(search);
  const rows = bootstrap[kind].filter((x) =>
    matchesSearchText(`${x.name} ${x.registration} ${'groupName' in x ? x.groupName : ''}`, terms),
  );
  return (
    <>
      <div className="page-heading">
        <div>
          <div className="eyebrow">ספר הכתובות העסקי</div>
          <h1>{kind === 'companies' ? 'חברות וקבוצות' : 'מוטבים'}</h1>
          <p>
            {kind === 'companies'
              ? 'חברות אם, חברות בנות והמסגרות שמשותפות להן.'
              : 'הגורמים שלטובתם מונפקות ערבויות.'}
          </p>
        </div>
        {can(bootstrap.user.role, 'write') && (
          <button className="button primary" onClick={onNew}>
            <Plus size={17} />
            {kind === 'companies' ? 'חברה חדשה' : 'מוטב חדש'}
          </button>
        )}
      </div>
      {kind === 'beneficiaries' && totals.data && (
        <section className="panel">
          <h2>חמשת המוטבים הגדולים לפי חשיפה משוערכת שטרם שוחררה</h2>
          <DonutChart
            data={totals.data}
            total={totals.data.reduce((n, r) => n + r.value, 0)}
            title="חשיפה לפי מוטב"
          />
        </section>
      )}
      <section className="panel">
        <div className="filter-toolbar">
          <label className="search-field">
            <Search size={18} />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={
                kind === 'companies' ? 'חיפוש לפי שם, ח.פ. או קבוצה' : 'חיפוש לפי שם או מספר מזהה'
              }
              aria-label="חיפוש במאגר"
            />
          </label>
          <span className="muted">{rows.length} רשומות</span>
        </div>
        {rows.length ? (
          <div className="directory-list">
            {rows.map((x) => (
              <article key={x.id}>
                <div className="directory-icon">
                  {kind === 'companies' ? <Building2 size={24} /> : <Landmark size={24} />}
                </div>
                <div>
                  <h3>{x.name}</h3>
                  <p>{x.registration || 'ללא מספר מזהה'}</p>
                </div>
                {'groupName' in x ? (
                  <>
                    <span>
                      {x.groupName}
                      <small>{x.industry}</small>
                    </span>
                    <span>
                      {x.parentId
                        ? `חברת בת של ${bootstrap.companies.find((c) => c.id === x.parentId)?.name}`
                        : 'חברה ראשית'}
                    </span>
                    <span className="tag">
                      {bootstrap.facilities.filter((f) => f.companyIds.includes(x.id)).length}{' '}
                      מסגרות
                    </span>
                  </>
                ) : (
                  <>
                    <span>
                      {x.kind === 'government' ? 'ממשלתי' : x.kind === 'private' ? 'פרטי' : 'אחר'}
                    </span>
                    <span>{x.address || '—'}</span>
                  </>
                )}
                {x.active === 0 && <span className="tag">לא פעיל</span>}
                {can(bootstrap.user.role, 'write') && (
                  <button className="button secondary" onClick={() => setEditing(x)}>
                    עריכה
                  </button>
                )}
              </article>
            ))}
          </div>
        ) : (
          <Empty />
        )}
      </section>
      {editing && (
        <DirectoryEditor
          record={editing}
          bootstrap={bootstrap}
          onClose={() => setEditing(undefined)}
          onSaved={() => {
            setEditing(undefined);
            onChanged();
          }}
        />
      )}
    </>
  );
}
