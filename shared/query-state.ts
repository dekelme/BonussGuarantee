export type QueryValue = string | number | boolean | Record<string, string> | undefined;

/** URLs contain view state only. Invalid or excessive values fall back safely. */
export function readQueryValue<T extends QueryValue>(
  search: string,
  key: string,
  fallback: T,
  allowed?: readonly string[],
): T {
  const raw = new URLSearchParams(search).get(key);
  if (raw === null || raw.length > 8000) return fallback;
  if (typeof fallback === 'number') {
    const n = Number(raw);
    return (
      /^\d+$/.test(raw) && Number.isSafeInteger(n) && n >= 1 && n <= 100000 ? n : fallback
    ) as T;
  }
  if (typeof fallback === 'boolean')
    return (raw === '1' ? true : raw === '0' ? false : fallback) as T;
  if (typeof fallback === 'object') {
    try {
      const value: unknown = JSON.parse(raw);
      if (!value || Array.isArray(value) || typeof value !== 'object') return fallback;
      const entries = Object.entries(value);
      if (
        entries.length > 30 ||
        entries.some(([k, v]) => k.length > 80 || typeof v !== 'string' || v.length > 1000)
      )
        return fallback;
      return Object.fromEntries(entries) as T;
    } catch {
      return fallback;
    }
  }
  return (allowed && !allowed.includes(raw) ? fallback : raw) as T;
}

export function patchQuery(search: string, changes: Record<string, QueryValue>) {
  const params = new URLSearchParams(search);
  for (const [key, value] of Object.entries(changes)) {
    if (value === undefined) params.delete(key);
    else
      params.set(
        key,
        typeof value === 'object'
          ? JSON.stringify(value)
          : typeof value === 'boolean'
            ? value
              ? '1'
              : '0'
            : String(value),
      );
  }
  return params.toString();
}
