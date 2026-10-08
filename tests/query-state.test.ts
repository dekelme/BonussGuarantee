import { describe, it, expect } from 'vitest';
import { patchQuery, readQueryValue } from '../shared/query-state';

describe('Shareable view state', () => {
  it('round trips Hebrew filters, pagination, tabs and display without losing unrelated fields', () => {
    const search = patchQuery('?page=guarantees&g.page=3', {
      'g.search': 'אביב & חברה',
      'g.view': 'grid',
      guarantee: 'deal-1',
      'guarantee.tab': 'agent',
      'g.filters': { companyId: 'c-1', amountFrom: '1000' },
    });
    expect(readQueryValue(search, 'g.search', '')).toBe('אביב & חברה');
    expect(readQueryValue(search, 'g.page', 1)).toBe(3);
    expect(readQueryValue(search, 'g.filters', {})).toEqual({
      companyId: 'c-1',
      amountFrom: '1000',
    });
    expect(readQueryValue(search, 'guarantee', undefined)).toBe('deal-1');
    expect(new URLSearchParams(patchQuery(search, { guarantee: undefined })).has('guarantee')).toBe(
      false,
    );
  });
  it('preserves explicit empty filters and rejects malformed or unbounded state', () => {
    expect(readQueryValue('?g.status=', 'g.status', 'active')).toBe('');
    for (const invalid of ['-1', '0', '1.5', 'Infinity', '100001', 'oops'])
      expect(readQueryValue(`?p=${invalid}`, 'p', 1)).toBe(1);
    expect(readQueryValue('?view=surprise', 'view', 'list', ['list', 'grid'])).toBe('list');
    expect(readQueryValue('?filters=%7Bbroken', 'filters', {})).toEqual({});
    expect(readQueryValue('?filters=%5B%5D', 'filters', {})).toEqual({});
    expect(readQueryValue('?filters=%7B%22x%22:5%7D', 'filters', {})).toEqual({});
    expect(readQueryValue('?flag=0', 'flag', true)).toBe(false);
  });
});
