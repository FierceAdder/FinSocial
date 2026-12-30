/** Stores daily bars up to the market date and prices every stock from them. */
const YahooFinance = require('yahoo-finance2').default;
const prisma = require('../utils/prisma');
const logger = require('../utils/logger');
const { sleep } = require('../utils/sleep');
const { upsertDailyHistory } = require('../utils/stockHistoryUpsert');
const { evaluatePriceAlertsForStock } = require('./priceAlertService');
const { DAY_MS, toBarDate, marketDate, marketDayEnd, isStale } = require('../utils/marketClock');
const STOCKS = require('../data/stocks');

const yf = new YahooFinance({ suppressNotices: ['yahooSurvey'] });

const PAUSE_MS = 500;
const RETRY_MS = 2000;
const TIMEOUT_MS = 15000;
const OVERLAP_DAYS = 10;
/** Fewer stored bars than this and the whole history is fetched again. */
const FULL_HISTORY_MIN_BARS = 250;

/** Database ticker to Yahoo symbol, where an older database used another name. */
const YAHOO_ALIASES = { 'KOTAK.NS': 'KOTAKBANK.NS' };
const yahooSymbol = (ticker) => YAHOO_ALIASES[ticker] || ticker;

const tenYearsBack = () => {
  const d = marketDate();
  d.setUTCFullYear(d.getUTCFullYear() - 10);
  return d;
};

async function fetchBars(ticker, from) {
  const day = marketDate();
  // period2 bounds the request itself; the filter below checks what comes back.
  const request = () => yf.chart(
    yahooSymbol(ticker),
    { period1: from, period2: marketDayEnd(), interval: '1d' },
    { fetchOptions: { signal: AbortSignal.timeout(TIMEOUT_MS) } },
  );
  let chart;
  try {
    chart = await request();
  } catch {
    await sleep(RETRY_MS);
    chart = await request();
  }

  const byDay = new Map();
  for (const q of chart?.quotes || []) {
    const { open, high, low, close } = q;
    if (![open, high, low, close].every(Number.isFinite)) continue;
    const date = toBarDate(q.date);
    if (!(date <= day)) continue;
    byDay.set(date.getTime(), { date, open, high, low, close, volume: q.volume ?? 0 });
  }
  return [...byDay.values()].sort((a, b) => a.date - b.date);
}

/** New bars for a stored stock. `split` means Yahoo rescaled history, so all of it was fetched again. */
async function fetchSince(stock, full) {
  const where = { stockId: stock.id };
  const [recent, count, earliest] = await Promise.all([
    prisma.stockHistory.findMany({ where, orderBy: { date: 'desc' }, take: OVERLAP_DAYS + 5 }),
    prisma.stockHistory.count({ where }),
    prisma.stockHistory.findFirst({ where, orderBy: { date: 'asc' } }),
  ]);
  const fullFrom = new Date(Math.min(tenYearsBack(), earliest?.date ?? Infinity));
  const from = !full && count >= FULL_HISTORY_MIN_BARS
    ? new Date(recent[0].date.getTime() - OVERLAP_DAYS * DAY_MS)
    : fullFrom;

  let bars = await fetchBars(stock.ticker, from);
  const stored = new Map(recent.map((b) => [b.date.getTime(), b.close]));
  // shortcut: after a split, users' holdings, average costs and alert targets are not adjusted.
  // Adjust them when corporate actions are tracked.
  const split = bars.some((b) => stored.has(b.date.getTime())
    && Math.abs(b.close / stored.get(b.date.getTime()) - 1) > 0.01);
  if (split && from !== fullFrom) bars = await fetchBars(stock.ticker, fullFrom);
  return { bars, split };
}

/** Stock columns from bars, newest first. */
function priceFields(bars) {
  // mcap and pe came from live quotes, so there is no lagged value to show.
  const empty = { mcap: null, pe: null };
  const [last, previous] = bars;
  if (!last) return { ...empty, price: 0, change: 0, changePct: 0, high52: null, low52: null, volume: null };

  const year = bars.filter((b) => b.date > last.date.getTime() - 365 * DAY_MS);
  // A stock that stopped trading has no daily move to show.
  const change = previous && !isStale(last.date) ? last.close - previous.close : 0;
  return {
    ...empty,
    price: last.close,
    change,
    changePct: previous?.close ? (change / previous.close) * 100 : 0,
    high52: Math.max(...year.map((b) => b.high)),
    low52: Math.min(...year.map((b) => b.low)),
    volume: last.volume,
    lastUpdated: last.date,
  };
}

/** Price a stock from its stored bars. Alerts run once for each new bar date. */
async function reprice(stock, { split = false } = {}) {
  const bars = await prisma.stockHistory.findMany({
    where: { stockId: stock.id, date: { lte: marketDate() } },
    orderBy: { date: 'desc' },
    take: 260,
  });
  const data = priceFields(bars);
  const before = { price: stock.price, lastUpdated: stock.lastUpdated };
  await prisma.stock.update({ where: { id: stock.id }, data });
  Object.assign(stock, data);
  if (!bars.length) return;

  try {
    // A wall-clock lastUpdated means the old price was a live quote, not a close to compare with.
    const wasClose = before.lastUpdated?.getTime() % DAY_MS === 0;
    if (split || !wasClose) {
      await prisma.priceAlert.updateMany({ where: { stockId: stock.id }, data: { lastPrice: data.price } });
    } else if (data.lastUpdated > before.lastUpdated) {
      await evaluatePriceAlertsForStock(stock.id, before.price, data.price);
    }
  } catch (err) {
    logger.warn('[PriceAlert] Evaluation failed', { ticker: stock.ticker, error: err.message });
  }
}

async function run({ full = false } = {}) {
  // First, without any network: nothing newer than the market date stays stored or priced.
  await prisma.stockHistory.deleteMany({ where: { date: { gt: marketDate() } } });
  const stocks = await prisma.stock.findMany();
  for (const stock of stocks) await reprice(stock);

  const known = new Set(stocks.map((s) => yahooSymbol(s.ticker)));
  const all = [...stocks, ...STOCKS.filter((s) => !known.has(s.ticker))];
  let imported = 0;
  let priced = 0;

  for (const entry of all) {
    try {
      const { bars, split } = entry.id
        ? await fetchSince(entry, full)
        : { bars: await fetchBars(entry.ticker, tenYearsBack()), split: false };
      if (!bars.length) throw new Error('No data from Yahoo');
      // A new stock is only created once it has a real price.
      const stock = entry.id ? entry : await prisma.stock.create({
        data: { ...entry, price: 0, change: 0, changePct: 0 },
      });
      imported += await upsertDailyHistory(stock.id, bars);
      await reprice(stock, { split });
      priced += 1;
    } catch (err) {
      logger.warn('[MarketSync] Stock failed', { ticker: entry.ticker, error: err.message });
    }
    await sleep(PAUSE_MS);
  }

  const result = { imported, priced, failed: all.length - priced };
  logger.info('[MarketSync] Done', result);
  return result;
}

let running = null;

/** @returns {Promise<{ imported: number, priced: number, failed: number }>} */
function syncMarket(options) {
  running ||= run(options).finally(() => { running = null; });
  return running;
}

module.exports = { syncMarket };
