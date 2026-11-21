export const initialVatBps = 1800;
export const vatSource = 'https://www.gov.il/he/pages/vat-history';

export function vatStatusText(sync: { succeeded: number } | null | undefined) {
  if (!sync) return 'מוצג השיעור הרשמי השמור. ממתין לבדיקה אוטומטית ראשונה.';
  return sync.succeeded
    ? 'שיעור מע״מ לפי רשות המסים'
    : 'מקור רשות המסים לא זמין. מוצג השיעור הרשמי האחרון שנשמר.';
}
