import { useState, useMemo } from 'react';
import type { Company } from '../../shared/domain';
import { matchesSearchText, searchTerms } from '../lib/search-text';
export function CompanySelection({
  companies,
  primaryId,
  selected = [],
}: {
  companies: Company[];
  primaryId: string;
  selected?: string[];
}) {
  const [search, setSearch] = useState('');
  const terms = searchTerms(search);
  const [checked, setChecked] = useState(new Set(selected));
  const { children, sorted } = useMemo(() => {
    const children = new Set([primaryId]),
      byParent = new Map<string, string[]>();
    for (const c of companies)
      if (c.parentId) {
        const ids = byParent.get(c.parentId) ?? [];
        ids.push(c.id);
        byParent.set(c.parentId, ids);
      }
    const pending = [primaryId];
    while (pending.length)
      for (const id of byParent.get(pending.pop()!) ?? [])
        if (!children.has(id)) {
          children.add(id);
          pending.push(id);
        }
    const sorted = [...companies].sort(
      (a, b) =>
        Number(b.id === primaryId) - Number(a.id === primaryId) ||
        Number(children.has(b.id)) - Number(children.has(a.id)) ||
        a.name.localeCompare(b.name, 'he'),
    );
    return { children, sorted };
  }, [companies, primaryId]);
  return (
    <div>
      <input
        type="search"
        aria-label="חיפוש חברות מורשות"
        placeholder="חיפוש לפי שם או ח.פ."
        value={search}
        onChange={(e) => setSearch(e.target.value)}
      />
      <div className="checkbox-grid">
        {sorted.map((c) => (
          <label key={c.id} hidden={!matchesSearchText(`${c.name} ${c.registration}`, terms)}>
            <input
              name="companyIds"
              type="checkbox"
              value={c.id}
              checked={c.id === primaryId || checked.has(c.id)}
              onChange={(e) =>
                c.id !== primaryId &&
                setChecked((prev) => {
                  const next = new Set(prev);
                  if (e.target.checked) next.add(c.id);
                  else next.delete(c.id);
                  return next;
                })
              }
            />
            {c.name}
            {c.id === primaryId ? ' · חברה ראשית' : children.has(c.id) ? ' · חברת בת' : ''}
          </label>
        ))}
      </div>
    </div>
  );
}
