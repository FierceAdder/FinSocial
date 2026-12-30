const prisma = require('../utils/prisma');
const logger = require('../utils/logger');
const { sanitizeFeedEvent } = require('../utils/feedAnonymize');
const { newsWindow } = require('../utils/marketClock');

const SIGNAL_STOCK_INCLUDE = {
  stock: { select: { ticker: true, displayTicker: true, name: true, price: true, changePct: true } },
};

const CANNED_SUMMARY = 'Market participants are monitoring this development';
const DASHBOARD_EXCLUDED_TICKERS = new Set(['SUNPHARMA.NS']);

function shuffleInPlace(arr) {
  for (let i = arr.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function summarizeSignalPool(pool) {
  const buy = pool.filter((s) => s.verdict === 'BUY').length;
  const sell = pool.filter((s) => s.verdict === 'SELL').length;
  const hold = pool.filter((s) => s.verdict === 'HOLD').length;
  return { total: pool.length, buy, sell, hold };
}

/** Latest signal per stock (full universe for stats / board sampling). */
async function buildLatestSignalPool() {
  const recent = await prisma.signal.findMany({
    where: { stock: { price: { gt: 0 } } },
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

/** Random dashboard board sample (excludes tickers like SUNPHARMA from the strip). */
async function fetchSignalBoardSample(limit = 5) {
  const pool = (await buildLatestSignalPool()).filter(
    (s) => !DASHBOARD_EXCLUDED_TICKERS.has(s.stock?.ticker)
  );
  shuffleInPlace(pool);
  return pool.slice(0, limit);
}

exports.getFeed = async (req, res) => {
  try {
    const page = parseInt(req.query.page) || 1;
    const limit = 20;
    const viewerUserId = req.user?.userId ?? null;

    const events = await prisma.feedEvent.findMany({
      where: { isPublic: true },
      orderBy: { createdAt: 'desc' },
      take: limit,
      skip: (page - 1) * limit,
    });

    res.json(events.map((e) => sanitizeFeedEvent(e, viewerUserId)));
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
    const signals = await fetchSignalBoardSample(limit);
    res.set('Cache-Control', 'no-store');
    res.json({ signals, stats: summarizeSignalPool(pool) });
  } catch (error) {
    logger.error('getSignalsTop error', { error: error.message });
    res.status(500).json({ error: 'Failed to fetch signals' });
  }
};
