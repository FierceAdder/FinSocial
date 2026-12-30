/** Stores daily bars up to the market date and prices every stock from them. */
const YahooFinance = require('yahoo-finance2').default;
const prisma = require('../utils/prisma');
const logger = require('../utils/logger');
const { sleep } = require('../utils/sleep');
const { evaluatePriceAlertsForStock } = require('./priceAlertService');
const { DAY_MS, toBarDate, marketDate, marketDayEnd, isStale, isBarDate } = require('../utils/marketClock');
const STOCKS = require('../data/stocks');

const yf = new YahooFinance({ suppressNotices: ['yahooSurvey'] });

const PAUSE_MS = 500;
const RETRY_MS = 2000;
const TIMEOUT_MS = 15000;
/** A reply with less than this share of the stored bar count is not trusted to replace them. */
const MIN_REPLY_SHARE = 0.9;
/** Stored closes compared with fetched ones to notice a split. */
const SPLIT_CHECK_BARS = 15;
/** Bars needed for the price columns (52 weeks). */
const PRICE_BARS = 260;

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

/** The whole history for a stored stock. `split` means Yahoo has rescaled it since it was stored. */
async function fetchHistory(stock) {
  const where = { stockId: stock.id };
  const [recent, count, earliest] = await Promise.all([
    prisma.stockHistory.findMany({ where, orderBy: { date: 'desc' }, take: SPLIT_CHECK_BARS }),
    prisma.stockHistory.count({ where }),
    prisma.stockHistory.findFirst({ where, orderBy: { date: 'asc' } }),
  ]);
  const bars = await fetchBars(stock.ticker, new Date(Math.min(tenYearsBack(), earliest?.date ?? Infinity)));
  if (bars.length < count * MIN_REPLY_SHARE) {
    throw new Error(`Yahoo returned ${bars.length} bars, ${count} are stored. Stored bars kept.`);
  }
  const stored = new Map(recent.map((b) => [b.date.getTime(), b.close]));
  // shortcut: after a split, users' holdings, average costs and alert targets are not adjusted.
  // Adjust them when corporate actions are tracked.
  const split = bars.some((b) => stored.has(b.date.getTime())
    && Math.abs(b.close / stored.get(b.date.getTime()) - 1) > 0.01);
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

/**
 * Price a stock from `bars` (newest first), replacing its stored history with `replace` when given.
 * One transaction, so an interruption leaves the old bars with the old price. Alerts run once per new bar date.
 */
async function applyPrices(stock, bars, { split = false, replace } = {}) {
  const data = priceFields(bars.slice(0, PRICE_BARS));
  const where = { stockId: stock.id };
  // A wall-clock lastUpdated means the price and signals came from live quotes.
  const liveEra = !isBarDate(stock.lastUpdated);
  const advanced = !liveEra && data.lastUpdated > stock.lastUpdated;
  const previous = stock.price;

  await prisma.$transaction([
    ...(replace ? [
      prisma.stockHistory.deleteMany({ where }),
      prisma.stockHistory.createMany({ data: replace.map((b) => ({ stockId: stock.id, ...b })) }),
    ] : []),
    prisma.stock.update({ where: { id: stock.id }, data }),
    ...(bars.length && (split || liveEra)
      ? [prisma.priceAlert.updateMany({ where, data: { lastPrice: data.price } })] : []),
    ...(liveEra ? [prisma.signal.deleteMany({ where })] : []),
  ]);
  Object.assign(stock, data);

  if (advanced && !split) {
    try {
      await evaluatePriceAlertsForStock(stock.id, previous, data.price);
    } catch (err) {
      logger.warn('[PriceAlert] Evaluation failed', { ticker: stock.ticker, error: err.message });
    }
  }
}

/** The offline step: nothing newer than the market date stays stored or priced. No network, no Redis. */
async function repriceFromStored() {
  await prisma.stockHistory.deleteMany({ where: { date: { gt: marketDate() } } });
  const stocks = await prisma.stock.findMany();
  for (const stock of stocks) {
    const bars = await prisma.stockHistory.findMany({
      where: { stockId: stock.id, date: { lte: marketDate() } },
      orderBy: { date: 'desc' },
      take: PRICE_BARS,
    });
    await applyPrices(stock, bars);
  }
  return stocks;
}

async function run() {
  const stocks = await repriceFromStored();

  const known = new Set(stocks.map((s) => yahooSymbol(s.ticker)));
  const all = [...stocks, ...STOCKS.filter((s) => !known.has(s.ticker))];
  let imported = 0;
  let priced = 0;

  for (const entry of all) {
    try {
      const { bars, split } = entry.id
        ? await fetchHistory(entry)
        : { bars: await fetchBars(entry.ticker, tenYearsBack()), split: false };
      if (!bars.length) throw new Error('No data from Yahoo');
      // A new stock is only created once it has a real price.
      const stock = entry.id ? entry : await prisma.stock.create({
        data: { ...entry, price: 0, change: 0, changePct: 0 },
      });
      await applyPrices(stock, bars.slice().reverse(), { split, replace: bars });
      imported += bars.length;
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
function syncMarket() {
  running ||= run().finally(() => { running = null; });
  return running;
}

module.exports = { syncMarket, repriceFromStored };
