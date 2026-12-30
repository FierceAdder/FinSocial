const mockChart = jest.fn();
jest.mock('yahoo-finance2', () => ({ default: jest.fn(() => ({ chart: mockChart })) }));
jest.mock('../src/utils/sleep', () => ({ sleep: jest.fn() }));
jest.mock('../src/utils/logger', () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn() }));
jest.mock('../src/services/priceAlertService', () => ({ evaluatePriceAlertsForStock: jest.fn() }));
jest.mock('../src/data/stocks', () => [
  { ticker: 'AAA.NS', displayTicker: 'AAA', name: 'A', sector: 'IT' },
  { ticker: 'NEW.NS', displayTicker: 'NEW', name: 'N', sector: 'IT' },
  { ticker: 'GONE.NS', displayTicker: 'GONE', name: 'G', sector: 'IT' },
]);

// A small in-memory database, so the tests check what ends up stored.
const mockDb = { stocks: [], bars: [], alerts: jest.fn() };
jest.mock('../src/utils/prisma', () => {
  const match = (b, w) => (!w.stockId || b.stockId === w.stockId)
    && (!w.date?.gt || b.date > w.date.gt)
    && (!w.date?.lte || b.date <= w.date.lte)
    && (!w.date?.in || w.date.in.some((d) => +d === +b.date));
  const sorted = (w, orderBy) => mockDb.bars.filter((b) => match(b, w))
    .sort((a, b) => (orderBy?.date === 'desc' ? b.date - a.date : a.date - b.date));
  return {
    $transaction: (ops) => Promise.all(ops),
    stock: {
      findMany: async () => mockDb.stocks.map((s) => ({ ...s })),
      create: async ({ data }) => {
        const row = { id: data.ticker, lastUpdated: new Date(), ...data };
        mockDb.stocks.push(row);
        return { ...row };
      },
      update: async ({ where, data }) => Object.assign(mockDb.stocks.find((s) => s.id === where.id), data),
    },
    stockHistory: {
      findMany: async ({ where, orderBy, take }) => sorted(where, orderBy).slice(0, take),
      findFirst: async ({ where, orderBy }) => sorted(where, orderBy)[0] ?? null,
      count: async ({ where }) => sorted(where).length,
      deleteMany: async ({ where }) => { mockDb.bars = mockDb.bars.filter((b) => !match(b, where)); },
      createMany: async ({ data }) => { mockDb.bars.push(...data); },
    },
    priceAlert: { updateMany: (...a) => mockDb.alerts(...a) },
  };
});

const { syncMarket } = require('../src/services/marketSync');
const { evaluatePriceAlertsForStock } = require('../src/services/priceAlertService');
const { marketDate, marketDayEnd, DAY_MS } = require('../src/utils/marketClock');

const day = (n) => new Date(Date.parse('2026-11-27T00:00:00Z') - n * DAY_MS);
/** A Yahoo quote, stamped at the NSE open. */
const quote = (date, close) => ({
  date: new Date(+date + 3.75 * 3600000), open: close, high: close + 1, low: close - 1, close, volume: 10,
});
const bar = (stockId, date, close) => ({ stockId, date, open: close, high: close, low: close, close, volume: 1 });
const stockRow = (ticker, extra) => ({
  id: ticker, ticker, price: 999, lastUpdated: day(1), mcap: 5, pe: 5, ...extra,
});
const serve = (bySymbol) => mockChart.mockImplementation(async (symbol, { period1 }) => {
  if (!bySymbol[symbol]) throw new Error('No data found, symbol may be delisted');
  return { quotes: bySymbol[symbol].filter((q) => q.date >= period1) };
});
const stored = (ticker) => mockDb.bars.filter((b) => b.stockId === ticker).sort((a, b) => a.date - b.date);
const row = (ticker) => mockDb.stocks.find((s) => s.ticker === ticker);

beforeEach(() => {
  jest.useFakeTimers({ now: new Date('2026-12-30T10:00:00Z'), doNotFake: ['nextTick', 'setImmediate'] });
  jest.clearAllMocks();
  mockDb.stocks = [stockRow('AAA.NS')];
  mockDb.bars = [bar('AAA.NS', day(2), 100), bar('AAA.NS', day(1), 110)];
});
afterEach(() => jest.useRealTimers());

it('never requests, stores or keeps a bar after the market date', async () => {
  mockDb.bars.push(bar('AAA.NS', day(-5), 500)); // stored by the old live code
  serve({ 'AAA.NS': [quote(day(2), 100), quote(day(1), 110), quote(day(0), 121), quote(day(-4), 500)] });
  await syncMarket();
  for (const [, options] of mockChart.mock.calls) expect(options.period2).toEqual(marketDayEnd());
  expect(Math.max(...mockDb.bars.map((b) => b.date))).toBe(+day(0));
  expect(Math.max(...mockDb.bars.map((b) => b.date))).toBeLessThanOrEqual(+marketDate());
  expect(row('AAA.NS')).toMatchObject({ price: 121, lastUpdated: day(0), mcap: null, pe: null });
  expect(row('AAA.NS').changePct).toBeCloseTo(10);
});

it('creates listed stocks that have data, and one failure does not stop the rest', async () => {
  serve({ 'AAA.NS': [quote(day(0), 110)], 'NEW.NS': [quote(day(1), 50), quote(day(0), 55)] });
  const result = await syncMarket();
  expect(result).toMatchObject({ priced: 2, failed: 1 });
  expect(row('NEW.NS')).toMatchObject({ price: 55, change: 5, high52: 56, low52: 49 });
  expect(row('GONE.NS')).toBeUndefined();
});

it('keeps the last known bar when Yahoo fails', async () => {
  serve({});
  const result = await syncMarket();
  expect(result.priced).toBe(0);
  expect(stored('AAA.NS')).toHaveLength(2);
  expect(row('AAA.NS').price).toBe(110);
});

it('shows no daily move for a stock that stopped trading', async () => {
  mockDb.bars = [bar('AAA.NS', day(31), 100), bar('AAA.NS', day(30), 125)];
  serve({});
  await syncMarket();
  expect(row('AAA.NS')).toMatchObject({ price: 125, change: 0, changePct: 0 });
});

it('evaluates alerts once for a new market day', async () => {
  mockDb.stocks = [stockRow('AAA.NS', { price: 110 })];
  serve({ 'AAA.NS': [quote(day(2), 100), quote(day(1), 110), quote(day(0), 111)] });
  await syncMarket();
  await syncMarket();
  expect(evaluatePriceAlertsForStock.mock.calls).toEqual([['AAA.NS', 110, 111]]);
});

it('does not compare a close with an old live price', async () => {
  mockDb.stocks = [stockRow('AAA.NS', { lastUpdated: new Date('2026-12-29T09:12:00Z') })];
  serve({ 'AAA.NS': [quote(day(1), 110)] });
  await syncMarket();
  expect(evaluatePriceAlertsForStock).not.toHaveBeenCalled();
  expect(mockDb.alerts).toHaveBeenCalledWith({ where: { stockId: 'AAA.NS' }, data: { lastPrice: 110 } });
});

it('refetches the whole history after a split, without firing alerts', async () => {
  // Enough bars that the normal run only asks for the last few days.
  mockDb.stocks = [stockRow('AAA.NS', { price: 100 })];
  mockDb.bars = Array.from({ length: 300 }, (_, i) => bar('AAA.NS', day(i + 1), 100));
  serve({ 'AAA.NS': [...mockDb.bars.map((b) => quote(b.date, 50)), quote(day(0), 50)] });
  await syncMarket();
  expect(new Set(stored('AAA.NS').map((b) => b.close))).toEqual(new Set([50]));
  expect(stored('AAA.NS')).toHaveLength(301);
  expect(evaluatePriceAlertsForStock).not.toHaveBeenCalled();
});

it('shares one run between callers', async () => {
  serve({ 'AAA.NS': [quote(day(0), 110)] });
  const [a, b] = await Promise.all([syncMarket(), syncMarket()]);
  expect(a).toBe(b);
});
