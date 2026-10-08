import { useSyncExternalStore, type SetStateAction } from 'react';
import { patchQuery, readQueryValue, type QueryValue } from '../../shared/query-state';

const changed = 'bonus-view-changed';
function subscribe(listener: () => void) {
  window.addEventListener('popstate', listener);
  window.addEventListener(changed, listener);
  return () => {
    window.removeEventListener('popstate', listener);
    window.removeEventListener(changed, listener);
  };
}
const snapshot = () => window.location.search;

export function updateView(
  changes: Record<string, QueryValue>,
  history: 'push' | 'replace' = 'replace',
) {
  const query = patchQuery(window.location.search, changes);
  const url = window.location.pathname + (query ? '?' + query : '') + window.location.hash;
  if (url === window.location.pathname + window.location.search + window.location.hash) return;
  window.history[history === 'push' ? 'pushState' : 'replaceState'](null, '', url);
  window.dispatchEvent(new Event(changed));
}

type QueryState<T> = [T, (next: SetStateAction<T>) => void];
type HistoryMode = 'push' | 'replace';
export function useQueryState(
  key: string,
  fallback: string,
  allowed?: readonly string[],
  history?: HistoryMode,
): QueryState<string>;
export function useQueryState(
  key: string,
  fallback: number,
  allowed?: readonly string[],
  history?: HistoryMode,
): QueryState<number>;
export function useQueryState(
  key: string,
  fallback: boolean,
  allowed?: readonly string[],
  history?: HistoryMode,
): QueryState<boolean>;
export function useQueryState<T extends QueryValue>(
  key: string,
  fallback: T,
  allowed?: readonly string[],
  history?: HistoryMode,
): QueryState<T>;
export function useQueryState<T extends QueryValue>(
  key: string,
  fallback: T,
  allowed?: readonly string[],
  history: HistoryMode = 'replace',
): QueryState<T> {
  const search = useSyncExternalStore(subscribe, snapshot, () => '');
  const value = readQueryValue(search, key, fallback, allowed);
  const set = (next: SetStateAction<T>) => {
    const current = readQueryValue(window.location.search, key, fallback, allowed);
    updateView({ [key]: typeof next === 'function' ? next(current) : next }, history);
  };
  return [value, set];
}
