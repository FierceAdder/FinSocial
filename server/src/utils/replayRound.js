/** Blind Replay rounds, built from daily bars ({ open, high, low, close, volume }, oldest first). */
const SHOWN = 90;
const HORIZON = 5;
const THRESHOLD = 1.5;

/** UP above +1.5%, DOWN below -1.5%, otherwise FLAT. */
function classifyReturn(pct) {
  if (pct > THRESHOLD) return 'UP';
  if (pct < -THRESHOLD) return 'DOWN';
  return 'FLAT';
}

/** cutIndex is the last visible day. Prices are rebased so its close is 100; dates are dropped. */
function buildRound(bars, cutIndex) {
  const start = cutIndex - SHOWN + 1;
  if (!Number.isInteger(cutIndex) || start < 0 || cutIndex + HORIZON >= bars.length) {
    throw new RangeError(`A round needs ${SHOWN} bars up to the cut and ${HORIZON} after it`);
  }
  const shown = bars.slice(start, cutIndex + 1);
  const cutClose = bars[cutIndex].close;
  const avgVolume = shown.reduce((sum, b) => sum + b.volume, 0) / SHOWN;
  const price = (p) => (p / cutClose) * 100;
  const all = bars.slice(start, cutIndex + HORIZON + 1).map((b, i) => ({
    i,
    o: price(b.open),
    h: price(b.high),
    l: price(b.low),
    c: price(b.close),
    v: avgVolume ? b.volume / avgVolume : 0,
  }));
  const returnPct = Math.round((bars[cutIndex + HORIZON].close / cutClose - 1) * 10000) / 100;
  return {
    bars: all.slice(0, SHOWN),
    outcomeBars: all.slice(SHOWN),
    returnPct,
    outcome: classifyReturn(returnPct),
  };
}

module.exports = { classifyReturn, buildRound, SHOWN, HORIZON };
