export const money = (minor: number, compact = false) =>
  new Intl.NumberFormat('he-IL', {
    style: 'currency',
    currency: 'ILS',
    maximumFractionDigits: compact ? 1 : 2,
    minimumFractionDigits: 0,
    notation: compact ? 'compact' : 'standard',
  }).format(minor / 100);
export const requestNumber = (id: string) => (id.startsWith('demo-') ? id : id.slice(0, 8));
export const date = (value: string) =>
  new Intl.DateTimeFormat('he-IL', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    timeZone: 'Asia/Jerusalem',
  }).format(new Date(value.length === 10 ? value + 'T12:00:00Z' : value));
export const percent = (n: number) => `${Math.round(n * 100)}%`;
export const datetime = (value: string) =>
  new Intl.DateTimeFormat('he-IL', {
    dateStyle: 'short',
    timeStyle: 'short',
    timeZone: 'Asia/Jerusalem',
  }).format(new Date(value));
