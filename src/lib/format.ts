export const money = (minor: number, compact = false) =>
  new Intl.NumberFormat('he-IL', {
    style: 'currency',
    currency: 'ILS',
    maximumFractionDigits: compact ? 1 : 2,
    minimumFractionDigits: 0,
    notation: compact ? 'compact' : 'standard',
  }).format(minor / 100);
export const requestNumber = (id: string) => (id.startsWith('demo-') ? id : id.slice(0, 8));
const dateFormat = new Intl.DateTimeFormat('he-IL', {
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  timeZone: 'Asia/Jerusalem',
});
const datetimeFormat = new Intl.DateTimeFormat('he-IL', {
  dateStyle: 'short',
  timeStyle: 'short',
  timeZone: 'Asia/Jerusalem',
});
function formatDate(value: string | null | undefined, formatter: Intl.DateTimeFormat) {
  if (!value) return '—';
  const parsed = new Date(value.length === 10 ? value + 'T12:00:00Z' : value);
  return Number.isFinite(parsed.getTime()) ? formatter.format(parsed) : '—';
}
export const date = (value?: string | null) => formatDate(value, dateFormat);
export const percent = (n: number) => `${Math.round(n * 100)}%`;
export const datetime = (value?: string | null) => formatDate(value, datetimeFormat);
