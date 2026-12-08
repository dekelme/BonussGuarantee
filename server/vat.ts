import type { Database } from './runtime-env';
import { today } from '../shared/domain';
import { initialVatBps, vatSource } from '../shared/vat';

export async function getVatBps(db: Database, date = today()) {
  const row = await db
    .prepare('SELECT rateBps FROM vat_rates WHERE effectiveOn<=? ORDER BY effectiveOn DESC LIMIT 1')
    .bind(date)
    .first<{ rateBps: number }>();
  return row?.rateBps ?? initialVatBps;
}

export function readVatHistory(html: string) {
  const rates = new Map<string, number>();
  for (const item of html.matchAll(/<li(?:\s[^>]*)?>([\s\S]*?)<\/li>/gi)) {
    const text = item[1].replace(/<[^>]*>/g, '').replace(/&(?:nbsp|#160);/g, ' ');
    if (!/מע.{0,5}מ/.test(text)) continue;
    const date = /\b(\d{1,2})[./](\d{1,2})[./](\d{4}|\d{2})\b/.exec(text);
    const percent = [...text.matchAll(/(\d{1,2}(?:\.\d{1,2})?)\s*%/g)].at(-1);
    if (!date || !percent) continue;
    const year =
      Number(date[3]) + (date[3].length === 2 ? (Number(date[3]) >= 76 ? 1900 : 2000) : 0);
    const timestamp = new Date(Date.UTC(year, Number(date[2]) - 1, Number(date[1])));
    const effectiveOn = timestamp.toISOString().slice(0, 10);
    const rate = Math.round(Number(percent[1]) * 100);
    if (
      timestamp.getUTCDate() !== Number(date[1]) ||
      timestamp.getUTCMonth() + 1 !== Number(date[2]) ||
      rate < 500 ||
      rate > 3000
    )
      throw new Error('Invalid VAT history entry');
    if (rates.has(effectiveOn) && rates.get(effectiveOn) !== rate)
      throw new Error('Conflicting VAT rates for the same date');
    rates.set(effectiveOn, rate);
  }
  if (rates.get('2025-01-01') !== initialVatBps) throw new Error('VAT history anchor missing');
  return rates;
}

export async function syncVat(db: Database) {
  const status = (succeeded: number) =>
    db
      .prepare(
        'INSERT INTO vat_sync_status(id,checkedAt,succeeded) VALUES(1,?,?) ON CONFLICT(id) DO UPDATE SET checkedAt=excluded.checkedAt,succeeded=excluded.succeeded',
      )
      .bind(new Date().toISOString(), succeeded);
  try {
    const response = await fetch(vatSource, { signal: AbortSignal.timeout(10000) });
    if (!response.ok) throw new Error('VAT source returned HTTP ' + response.status);
    const rates = readVatHistory(await response.text());
    await db.batch([
      ...[...rates]
        .filter(([date]) => date >= '2025-01-01')
        .map(([date, rate]) =>
          db
            .prepare('INSERT OR IGNORE INTO vat_rates(effectiveOn,rateBps) VALUES(?,?)')
            .bind(date, rate),
        ),
      status(1),
    ]);
  } catch (error) {
    await status(0).run();
    throw error;
  }
}
