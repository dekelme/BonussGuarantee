import { useEffect, useState } from 'react';
import { rolePreviewHeaders, clearPreviewSelection } from '../features/role-preview/state';
export async function api<T>(path: string, body?: unknown): Promise<T> {
  const response = await fetch(`/api${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: {
      ...rolePreviewHeaders(path),
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data: unknown = await response.json().catch(() => null);
  if (response.status === 401 || (path === '/auth/logout' && response.ok)) clearPreviewSelection();
  if (
    response.status === 401 &&
    (!path.startsWith('/auth/') || ['/auth/password', '/auth/logout'].includes(path))
  )
    window.dispatchEvent(new Event('session-expired'));
  if (!response.ok)
    throw new Error(
      typeof data === 'object' && data && 'error' in data
        ? String(data.error)
        : 'לא ניתן להשלים את הפעולה',
    );
  if (data === null) throw new Error('לא התקבלה תשובה תקינה מהשרת. יש לנסות שוב.');
  return data as T;
}
export function useApi<T>(path: string | null, revision = 0) {
  const [data, setData] = useState<T>();
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    let current = true;
    setLoading(true);
    setError('');
    if (!path) {
      setData(undefined);
      setLoading(false);
      return;
    }
    api<T>(path)
      .then((v) => {
        if (current) setData(v);
      })
      .catch((e: Error) => {
        if (current) setError(e.message);
      })
      .finally(() => {
        if (current) setLoading(false);
      });
    return () => {
      current = false;
    };
  }, [path, revision]);
  return { data, error, loading };
}
