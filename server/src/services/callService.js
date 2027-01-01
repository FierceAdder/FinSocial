/** Community calls: scoring against stored bars, and what the pages show about them. */
const prisma = require('../utils/prisma');
const logger = require('../utils/logger');
const { marketDate } = require('../utils/marketClock');

/** Trading days are stored bars, so holidays and gaps do not count. */
const HORIZON = 5;
/** A barDate bar still missing after this many later bars is not coming back. */
const VOID_AFTER = 10;
const THRESHOLD_PCT = 1.5;
const OPEN_LIMIT = 50;
const SCORED_LIMIT = 20;

/**
 * Null until 5 bars are stored after barDate. Both closes come from `bars`, not from entryPrice,
 * so a split that rewrites the history is not read as a move.
 */
function scoreCall(call, bars) {
  const sorted = [...bars].sort((a, b) => a.date - b.date);
  const start = sorted.findIndex((b) => b.date.getTime() === call.barDate.getTime());
  if (start < 0 || !sorted[start + HORIZON]) return null;
  // Rounded so that exactly 1.5% is not pushed over the line by floating point.
  const returnPct = Math.round((sorted[start + HORIZON].close / sorted[start].close - 1) * 1e8) / 1e6;
  return { returnPct, correct: call.direction === 'BUY' ? returnPct > THRESHOLD_PCT : returnPct < -THRESHOLD_PCT };
}

/** True once the 5th bar is visible, so the result can be known whether or not the job has run. */
const isDue = async ({ stockId, barDate }) => await prisma.stockHistory.count({
  where: { stockId, date: { gt: barDate, lte: marketDate() } },
}) >= HORIZON;

/** A call whose barDate bar a sync dropped can never be scored; void frees the user's open slot. */
async function voidIfStranded({ id, stockId, barDate }) {
  const stored = await prisma.stockHistory.count({ where: { stockId, date: barDate } });
  if (stored) return;
  const later = await prisma.stockHistory.count({ where: { stockId, date: { gt: barDate, lte: marketDate() } } });
  if (later < VOID_AFTER) return;
  await prisma.communityCall.updateMany({ where: { id, status: 'open' }, data: { status: 'void' } });
  logger.warn('[Calls] Voided: the bar it started from is gone', { callId: id });
}

/** @returns {Promise<number>} how many calls this run scored */
async function scoreOpenCalls() {
  const open = await prisma.communityCall.findMany({ where: { status: 'open' } });
  let scored = 0;
  // shortcut: one query per open call; group by stock if open calls reach thousands.
  for (const call of open) {
    const bars = await prisma.stockHistory.findMany({
      where: { stockId: call.stockId, date: { gte: call.barDate, lte: marketDate() } },
      orderBy: { date: 'asc' },
      take: HORIZON + 1,
    });
    const result = scoreCall(call, bars);
    if (!result) {
      if (bars[0]?.date.getTime() !== call.barDate.getTime()) await voidIfStranded(call);
      continue;
    }
    // Only an open call changes, so two runs at once score it once.
    const { count } = await prisma.communityCall.updateMany({
      where: { id: call.id, status: 'open' }, data: { status: 'scored', ...result },
    });
    scored += count;
  }
  if (scored) logger.info('[Calls] Scored', { scored });
  return scored;
}

/** Open BUY and SELL calls per stock. One open call per user and stock, so buy + sell is people. */
async function consensus(stockId) {
  const rows = await prisma.communityCall.groupBy({
    by: ['stockId', 'direction'],
    where: { status: 'open', ...(stockId && { stockId }) },
    _count: { _all: true },
  });
  const stocks = await prisma.stock.findMany({
    where: { id: { in: rows.map((r) => r.stockId) } },
    select: { id: true, ticker: true, displayTicker: true },
  });
  const count = (id, direction) => rows.find((r) => r.stockId === id && r.direction === direction)?._count._all ?? 0;
  return stocks
    .map((s) => ({
      stockId: s.id, ticker: s.ticker, displayTicker: s.displayTicker, buy: count(s.id, 'BUY'), sell: count(s.id, 'SELL'),
    }))
    .sort((a, b) => b.buy + b.sell - a.buy - a.sell || a.displayTicker.localeCompare(b.displayTicker));
}

/**
 * Open calls by backing, then recent results. Authors are named as in the forum; no user id or
 * clock time goes out. That does not rule out matching a call to the pseudonymous trade feed: with
 * few traders, the same stock, price and date can give it away. Accepted limit.
 */
async function listCalls({ viewerId, stockId }) {
  const find = (status, take, orderBy, only) => prisma.communityCall.findMany({
    where: { status, ...(stockId && { stockId }), ...only },
    orderBy,
    take,
    include: {
      user: { select: { username: true } },
      stock: { select: { ticker: true, displayTicker: true, name: true } },
      _count: { select: { backings: true } },
      backings: { where: { userId: viewerId ?? '' }, select: { id: true } },
    },
  });
  const byBacking = [{ backings: { _count: 'desc' } }, { createdAt: 'desc' }];
  const [top, mine, scored] = await Promise.all([
    find('open', OPEN_LIMIT, byBacking),
    // The viewer's own, even when fifty better backed calls are ahead of them.
    viewerId ? find('open', undefined, byBacking, { userId: viewerId }) : [],
    find('scored', SCORED_LIMIT, [{ barDate: 'desc' }, { createdAt: 'desc' }]),
  ]);
  const open = [...top, ...mine.filter((m) => !top.some((t) => t.id === m.id))];

  const past = await prisma.communityCall.groupBy({
    by: ['userId', 'correct'],
    where: { status: 'scored', userId: { in: [...new Set([...open, ...scored].map((c) => c.userId))] } },
    _count: { _all: true },
  });
  const record = (userId) => {
    const mine = past.filter((r) => r.userId === userId);
    const total = mine.reduce((sum, r) => sum + r._count._all, 0);
    return total ? { right: mine.find((r) => r.correct)?._count._all ?? 0, total } : null;
  };

  const present = (c) => ({
    id: c.id,
    direction: c.direction,
    reason: c.reason,
    barDate: c.barDate,
    entryPrice: c.entryPrice,
    status: c.status,
    returnPct: c.returnPct,
    correct: c.correct,
    ticker: c.stock.ticker,
    displayTicker: c.stock.displayTicker,
    stockName: c.stock.name,
    author: c.user.username,
    record: record(c.userId),
    backers: c._count.backings,
    backed: c.backings.length > 0,
    isOwn: c.userId === viewerId,
  });
  return { open: open.map(present), scored: scored.map(present), consensus: await consensus(stockId) };
}

module.exports = { scoreCall, scoreOpenCalls, isDue, listCalls, HORIZON };
