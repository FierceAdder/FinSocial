const prisma = require('./prisma');
const { marketDate } = require('./marketClock');

/** Max daily bars per range (~trading days). */
const TRADING_DAY_TAKE = {
  '1w':  7,
  '1m':  22,
  '3m':  66,
  '1y':  252,
  '2y':  560,
  '5y':  1260,
  '10y': 2520,
};

const VALID_RANGES = new Set(Object.keys(TRADING_DAY_TAKE));

function normalizeRange(raw) {
  if (!raw || typeof raw !== 'string') return '2y';
  const key = raw.trim().toLowerCase().replace(/\s+/g, '');
  const aliases = {
    '1week':   '1w',
    '1wk':     '1w',
    '1month':  '1m',
    '1mo':     '1m',
    '3month':  '3m',
    '3months': '3m',
    '3mo':     '3m',
    '1year':   '1y',
    '1yr':     '1y',
    '2year':   '2y',
    '2years':  '2y',
    '2yr':     '2y',
    '5year':   '5y',
    '5years':  '5y',
    '5yr':     '5y',
    '10year':  '10y',
    '10years': '10y',
    '10yr':    '10y',
  };
  const mapped = aliases[key] || key;
  return VALID_RANGES.has(mapped) ? mapped : '2y';
}

/** Stored daily bars up to the market date, oldest first. */
async function fetchHistoryForRange(stockId, rangeInput) {
  const range = normalizeRange(rangeInput);
  const desc = await prisma.stockHistory.findMany({
    where: { stockId, date: { lte: marketDate() } },
    orderBy: { date: 'desc' },
    take: TRADING_DAY_TAKE[range],
  });
  const history = desc.reverse().map(({ date, open, high, low, close, volume }) => (
    { date, open, high, low, close, volume }
  ));
  return { history, range };
}

module.exports = {
  normalizeRange,
  fetchHistoryForRange,
  VALID_RANGES,
  TRADING_DAY_TAKE,
};
