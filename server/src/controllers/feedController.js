const prisma = require('../utils/prisma');
const logger = require('../utils/logger');
const { sanitizeFeedEvent } = require('../utils/feedAnonymize');
const { newsWindow } = require('../utils/marketClock');
const { withSocial, parseCursor, followedTickers } = require('./feedSocialController');

const SIGNAL_STOCK_INCLUDE = {
  stock: { select: { ticker: true, displayTicker: true, name: true, price: true, changePct: true } },
};

const CANNED_SUMMARY = 'Market participants are monitoring this development';

function summarizeSignalPool(pool) {
  const count = (level) => pool.filter((s) => s.swingLevel === level).length;
  return { total: pool.length, wild: count('wild'), usual: count('usual'), calm: count('calm') };
}

/** Latest model signal per stock (full universe for the stats and the board). */
async function buildLatestSignalPool() {
  const recent = await prisma.signal.findMany({
    where: { source: 'model', stock: { price: { gt: 0 } } },
    include: SIGNAL_STOCK_INCLUDE,
    orderBy: { createdAt: 'desc' },
    take: 500,
  });

  const latestByStock = new Map();
  for (const sig of recent) {
    if (!latestByStock.has(sig.stockId)) {
      latestByStock.set(sig.stockId, sig);
    }
  }

  return [...latestByStock.values()];
}

/** Votes as they stand now: the signal itself is only recomputed once per market date. */
async function withLiveVotes(signals) {
  const rows = await prisma.sentimentVote.groupBy({
    by: ['stockId', 'vote'],
    where: { stockId: { in: signals.map((s) => s.stockId) } },
    _count: { vote: true },
  });
  return signals.map((s) => {
    const mine = rows.filter((r) => r.stockId === s.stockId);
    const total = mine.reduce((sum, r) => sum + r._count.vote, 0);
    const bullish = mine.find((r) => r.vote === 'bullish')?._count.vote ?? 0;
    return { ...s, sentimentTotal: total, communityScore: total ? Math.round((bullish / total) * 100) : null };
  });
}

exports.getFeed = async (req, res) => {
  try {
    const { page = '1', following, before } = req.query;
    if (typeof page !== 'string' || !/^[1-9]\d{0,3}$/.test(page)) {
      return res.status(400).json({ error: 'page must be a whole number from 1' });
    }
    const limit = 20;
    const viewerUserId = req.user?.userId ?? null;
    const where = { isPublic: true };
    // `before` is "<createdAt>_<id>" of the last post already held. Unlike a page number, new posts do not shift it.
    if (before !== undefined) {
      const cursor = parseCursor(before);
      if (!cursor) return res.status(400).json({ error: 'before is not valid' });
      where.OR = [{ createdAt: { lt: cursor.at } }, { createdAt: cursor.at, id: { lt: cursor.id } }];
    }
    let followed;
    if (following === '1') {
      if (!viewerUserId) return res.status(401).json({ error: 'Sign in to see the stocks you follow' });
      followed = await followedTickers(viewerUserId);
      where.ticker = { in: followed };
    }

    const events = await prisma.feedEvent.findMany({
      where,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit,
      skip: (Number(page) - 1) * limit,
    });

    res.json(await withSocial(events, viewerUserId, followed));
  } catch (error) {
    logger.error('getFeed error', { error: error.message });
    res.status(500).json({ error: 'Failed to fetch feed' });
  }
};

exports.getNews = async (req, res) => {
  try {
    const limit = Math.min(parseInt(req.query.limit, 10) || 20, 50);
    const { from, to } = newsWindow();
    const articles = await prisma.newsArticle.findMany({
      where: { publishedAt: { gte: from, lte: to } },
      orderBy: { publishedAt: 'desc' },
      take: limit,
      select: {
        id: true,
        title: true,
        summary: true,
        description: true,
        source: true,
        url: true,
        tickers: true,
        sentiment: true,
        publishedAt: true,
        createdAt: true,
      },
    });
    res.set('Cache-Control', 'no-store');
    // Older rows may hold the AI service's stock sentence instead of a real summary.
    res.json(articles.map((a) => (
      a.summary?.includes(CANNED_SUMMARY) ? { ...a, summary: null } : a
    )));
  } catch (error) {
    logger.error('getNews error', { error: error.message });
    res.status(500).json({ error: 'Failed to fetch news' });
  }
};

exports.getSignalsTop = async (req, res) => {
  try {
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 5, 1), 20);
    const pool = await buildLatestSignalPool();
    // The board is the largest expected moves, so what it shows can be said in one line.
    const signals = [...pool].sort((a, b) => b.expectedSwing - a.expectedSwing).slice(0, limit);
    res.set('Cache-Control', 'no-store');
    res.json({ signals: await withLiveVotes(signals), stats: summarizeSignalPool(pool) });
  } catch (error) {
    logger.error('getSignalsTop error', { error: error.message });
    res.status(500).json({ error: 'Failed to fetch signals' });
  }
};
