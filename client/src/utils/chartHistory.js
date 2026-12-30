/** ~Trading-day bar limits (must match server TRADING_DAY_TAKE). */
export const RANGE_BAR_LIMITS = {
  '1w':  7,
  '1m':  22,
  '3m':  66,
  '1y':  252,
  '2y':  560,
  '5y':  1260,
  '10y': 2520,
};

const RANGE_LOOKBACK_DAYS = {
  '1w':  10,
  '1m':  35,
  '3m':  100,
  '1y':  380,
  '2y':  760,
  '5y':  1900,
  '10y': 3800,
};

const IST = 'Asia/Kolkata';

/** Trim history to the selected range (daily bars by count). */
export function applyChartRange(history = [], range = '2y') {
  if (!history?.length) return [];
  const limit = RANGE_BAR_LIMITS[range] ?? RANGE_BAR_LIMITS['2y'];
  return history.slice(-limit);
}

/** Slice daily rows ending at endDate (inclusive) — Hindsight. */
export function sliceHistoryForRange(history = [], range = '2y', endDate = null) {
  if (!history.length) return [];
  const lookback = RANGE_LOOKBACK_DAYS[range] ?? RANGE_LOOKBACK_DAYS['2y'];
  const end = endDate ? new Date(`${endDate}T23:59:59`) : new Date(history[history.length - 1].date);
  const start = new Date(end);
  start.setDate(start.getDate() - lookback);

  let sliced = history.filter((d) => {
    const dt = new Date(d.date);
    return dt >= start && dt <= end;
  });

  const limit = RANGE_BAR_LIMITS[range];
  if (limit && sliced.length > limit) {
    sliced = sliced.slice(-limit);
  }

  return sliced;
}

/** Map API history rows to chart data points. */
export function mapHistoryToChartData(history = []) {
  return (history || [])
    .filter((d) => d && Number.isFinite(d.close))
    .map((d) => {
      const dt = new Date(d.date);
      const date = dt.toLocaleDateString('en-IN', {
        timeZone: IST,
        month: 'short',
        day: 'numeric',
        year: 'numeric',
      });
      return {
        date,
        open: d.open,
        close: d.close,
        high: d.high,
        low: d.low,
        volume: d.volume,
        rawDate: dt,
      };
    });
}

/** Build chart points for a range from raw API history. */
export function historyToChartData(history, range) {
  return mapHistoryToChartData(applyChartRange(history, range));
}
