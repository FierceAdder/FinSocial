/**
 * Map app chart rows to TradingView Lightweight Charts series data.
 */

function toTime(row) {
  const dt = row.rawDate instanceof Date ? row.rawDate : new Date(row.date);
  return Number.isNaN(dt.getTime()) ? null : dt.toISOString().slice(0, 10);
}

/**
 * @param {Array<{ date: string, time?: number, open, high, low, close, volume?, rawDate? }>} chartData
 */
export function toLwcCandles(chartData) {
  const seen = new Set();
  const out = [];

  for (const row of chartData || []) {
    if (!row || !Number.isFinite(row.close)) continue;
    const time = toTime(row);
    if (time == null || seen.has(time)) continue;
    seen.add(time);
    out.push({
      time,
      open: row.open,
      high: row.high,
      low: row.low,
      close: row.close,
    });
  }

  out.sort((a, b) => a.time.localeCompare(b.time));

  return out;
}

/**
 * @param {Array} chartData
 */
export function toLwcVolume(chartData) {
  const seen = new Set();
  const out = [];

  for (const row of chartData || []) {
    if (!row || !Number.isFinite(row.close)) continue;
    const time = toTime(row);
    if (time == null || seen.has(time)) continue;
    seen.add(time);
    const vol = Number(row.volume);
    out.push({
      time,
      value: Number.isFinite(vol) ? vol : 0,
      color: row.close >= row.open ? 'rgba(22,163,74,0.45)' : 'rgba(220,38,38,0.45)',
    });
  }

  out.sort((a, b) => a.time.localeCompare(b.time));

  return out;
}
