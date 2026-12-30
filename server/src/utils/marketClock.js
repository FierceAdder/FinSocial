/** The market runs behind the calendar: Indian rules set a 30-day lag for educational use of price data. */
const MARKET_LAG_DAYS = 31;
const DAY_MS = 24 * 60 * 60 * 1000;
const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;
/** A last bar older than this, counted from the market date, is no longer a current price. */
const STALE_PRICE_DAYS = 10;
/** News shown beside a price is from this many days up to the market date. */
const NEWS_WINDOW_DAYS = 7;

/** UTC midnight of the IST calendar day that `date` falls in. */
const toBarDate = (date) => new Date(Math.floor((new Date(date).getTime() + IST_OFFSET_MS) / DAY_MS) * DAY_MS);

/** The newest bar date the app may show. */
const marketDate = (now = new Date()) => new Date(toBarDate(now).getTime() - MARKET_LAG_DAYS * DAY_MS);

/** Last instant of the market date in IST. */
const marketDayEnd = (now = new Date()) => new Date(marketDate(now).getTime() + DAY_MS - IST_OFFSET_MS - 1);

const dayString = (date) => date.toISOString().slice(0, 10);

/** Bar dates are UTC midnight. A wall-clock time is not one. */
const isBarDate = (date) => new Date(date).getTime() % DAY_MS === 0;

const newsWindow = () => {
  const to = marketDayEnd();
  return { from: new Date(to.getTime() - NEWS_WINDOW_DAYS * DAY_MS), to };
};

const isStale = (barDate) => marketDate() - new Date(barDate) > STALE_PRICE_DAYS * DAY_MS;

module.exports = { MARKET_LAG_DAYS, DAY_MS, toBarDate, marketDate, marketDayEnd, dayString, isStale, isBarDate, newsWindow };
