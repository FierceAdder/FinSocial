/** Blind Replay: choosing rounds, revealing them and scoring calls. */
const prisma = require('../utils/prisma');
const { buildRound, SHOWN, HORIZON } = require('../utils/replayRound');
const { DAY_MS, marketDate, dayString } = require('../utils/marketClock');

const WINDOW = SHOWN + HORIZON;
const FIRST_CUT = new Date('2020-01-01'); // the stored model predictions start here
const ATTEMPTS = 20;
const MAX_DAY_MOVE = 0.4;
const MAX_GAP_DAYS = 15;
const MIN_SCORED = 20;
const Z = 1.96;

const randomInt = (min, max) => min + Math.floor(Math.random() * (max - min + 1));

/** False for bars that are broken or would give the answer away. */
function isUsableWindow(bars) {
  return bars.every((bar, i) => {
    if (![bar.open, bar.high, bar.low, bar.close].every((p) => Number.isFinite(p) && p > 0)) return false;
    if (!i) return true;
    const prev = bars[i - 1];
    return Math.abs(bar.close / prev.close - 1) <= MAX_DAY_MOVE && bar.date - prev.date <= MAX_GAP_DAYS * DAY_MS;
  });
}

/** A round not called by this user, from a random stock and cut; null when none can be made. */
async function createRound(userId) {
  const stocks = await prisma.stock.findMany({ select: { id: true } });
  if (!stocks.length) return null;
  const upTo = { lte: marketDate() };

  for (let attempt = 0; attempt < ATTEMPTS; attempt += 1) {
    const { id: stockId } = stocks[randomInt(0, stocks.length - 1)];
    const total = await prisma.stockHistory.count({ where: { stockId, date: upTo } });
    if (total < WINDOW) continue;
    const early = await prisma.stockHistory.count({ where: { stockId, date: { lt: FIRST_CUT, lte: upTo.lte } } });
    // Cut positions, oldest bar = 0. Fall back to any cut when none since FIRST_CUT has enough bars.
    const last = total - HORIZON - 1;
    const first = early > last ? SHOWN - 1 : Math.max(SHOWN - 1, early);
    const bars = await prisma.stockHistory.findMany({
      where: { stockId, date: upTo },
      orderBy: { date: 'asc' },
      skip: randomInt(first, last) - (SHOWN - 1),
      take: WINDOW,
    });
    if (bars.length < WINDOW || !isUsableWindow(bars)) continue;

    const cutDate = bars[SHOWN - 1].date;
    try {
      return await prisma.replayRound.create({ data: { stockId, cutDate, ...buildRound(bars, SHOWN - 1) } });
    } catch (error) {
      if (error.code !== 'P2002') throw error;
      const existing = await prisma.replayRound.findFirst({ where: { stockId, cutDate, calls: { none: { userId } } } });
      if (existing) return existing;
    }
  }
  return null;
}

/**
 * The user's round: the one they were last given until they call it, else the uncalled round most
 * people have played, else a new one.
 */
async function nextRound(userId, pendingId) {
  const uncalled = { calls: { none: { userId } } };
  if (pendingId) {
    const pending = await prisma.replayRound.findFirst({ where: { id: pendingId, ...uncalled } });
    if (pending) return pending;
  }
  // shortcut: counts every call on each request; keep a counter on ReplayRound if calls reach millions.
  const picked = await prisma.replayRound.findFirst({
    where: uncalled,
    orderBy: [{ calls: { _count: 'desc' } }, { createdAt: 'asc' }, { id: 'asc' }],
  }) || await createRound(userId);
  if (!picked) return null;

  // Only replaces the value read above, so when two tabs ask at once both get the first one's round.
  const { count } = await prisma.user.updateMany({
    where: { id: userId, pendingRoundId: pendingId },
    data: { pendingRoundId: picked.id },
  });
  if (count) return picked;
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { pendingRoundId: true } });
  return prisma.replayRound.findUnique({ where: { id: user.pendingRoundId } });
}

/** Everything a player may see before calling. */
const publicRound = (round) => ({ id: round.id, horizon: HORIZON, bars: round.bars });

/** Everyone's split, or with a channelId only the calls made from that room's card. */
async function crowdFor(roundId, channelId) {
  const where = { roundId, ...(channelId && { channelId }) };
  const rows = await prisma.roundCall.groupBy({ by: ['direction'], where, _count: { _all: true } });
  const count = (direction) => rows.find((r) => r.direction === direction)?._count._all ?? 0;
  const [up, flat, down] = ['UP', 'FLAT', 'DOWN'].map(count);
  return { n: up + flat + down, up, flat, down };
}

async function modelFor({ stockId, cutDate, outcome }) {
  const p = await prisma.oosPrediction.findFirst({
    where: { stockId, date: cutDate },
    orderBy: { modelVersion: 'desc' },
  });
  if (!p) return null;
  const probs = [p.sellProb, p.holdProb, p.buyProb];
  const direction = ['DOWN', 'FLAT', 'UP'][probs.indexOf(Math.max(...probs))];
  return { direction, correct: direction === outcome };
}

/** The answer, for a player who has called. `round` includes its stock. */
async function reveal(round, mine) {
  const [crowd, model] = await Promise.all([crowdFor(round.id), modelFor(round)]);
  return {
    ticker: round.stock.ticker,
    name: round.stock.name,
    sector: round.stock.sector,
    cutDate: dayString(round.cutDate),
    outcomeBars: round.outcomeBars,
    returnPct: round.returnPct,
    outcome: round.outcome,
    direction: mine.direction,
    correct: mine.correct,
    crowd,
    model,
  };
}

/**
 * A player's record from [{ correct, outcome }]. `baseline` is what always guessing the most common
 * outcome of those rounds would have scored; low and high are the 95% Wilson interval of hitRate.
 */
function scoreCalls(calls) {
  const n = calls.length;
  const correct = calls.filter((c) => c.correct).length;
  if (n < MIN_SCORED) return { n, correct, hitRate: null, baseline: null, low: null, high: null };

  const hitRate = correct / n;
  const counts = {};
  for (const { outcome } of calls) counts[outcome] = (counts[outcome] || 0) + 1;
  const scale = 1 + (Z * Z) / n;
  const centre = (hitRate + (Z * Z) / (2 * n)) / scale;
  const half = (Z / scale) * Math.sqrt((hitRate * (1 - hitRate)) / n + (Z * Z) / (4 * n * n));
  return {
    n,
    correct,
    hitRate,
    baseline: Math.max(...Object.values(counts)) / n,
    low: Math.max(0, centre - half),
    high: Math.min(1, centre + half),
  };
}

module.exports = { isUsableWindow, createRound, nextRound, publicRound, crowdFor, reveal, scoreCalls };
