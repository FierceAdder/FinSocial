const prisma = require('../utils/prisma');
const logger = require('../utils/logger');
const { mlBaseUrl, internalPost } = require('../utils/serviceUrls');
const { notificationQueue } = require('../jobs/index');

const ML_URL = mlBaseUrl();
const PREDICT_TIMEOUT_MS = 10000;
const STOCK_DELAY_MS = 200;

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

/** The model's own numbers, unmixed. */
function modelRow(data) {
  const { direction, swing } = data;
  return {
    source: 'model',
    verdict: direction.call,
    confidence: Math.round(direction[direction.call.toLowerCase()] * 100),
    buyProb: direction.up,
    holdProb: direction.flat,
    sellProb: direction.down,
    expectedSwing: swing.expected_pct,
    usualSwing: swing.usual_pct,
    swingLevel: swing.level,
    asOf: new Date(data.as_of),
    modelVersion: String(data.model_version),
    reasoning: data.reasoning,
    rsi: data.technicals?.rsi ?? null,
    macd: data.technicals?.macd ?? null,
  };
}

/** Community votes are stored beside the model's numbers, never blended into them. */
async function communityVotes(stockId) {
  const rows = await prisma.sentimentVote.groupBy({ by: ['vote'], where: { stockId }, _count: { vote: true } });
  const total = rows.reduce((sum, r) => sum + r._count.vote, 0);
  const bullish = rows.find((r) => r.vote === 'bullish')?._count.vote ?? 0;
  return { sentimentTotal: total, communityScore: total ? Math.round((bullish / total) * 100) : null };
}

/** One transaction, so a stock is never without its row. */
function replaceSignal(stockId, data) {
  return prisma.$transaction([
    prisma.signal.deleteMany({ where: { stockId } }),
    prisma.signal.create({ data: { stockId, ...data } }),
  ]);
}

/** About the size of the move only: the direction guess is too weak to notify anyone about. */
async function notifyWatchers(stock, row) {
  const watchers = await prisma.watchlistItem.findMany({ where: { stockId: stock.id }, select: { userId: true } });
  const name = stock.ticker.replace(/\.(NS|BO)$/, '');
  for (const { userId } of watchers) {
    const notification = await prisma.notification.create({
      data: {
        userId,
        type: 'signal_alert',
        title: `Bigger moves than usual expected: ${name}`,
        body: `Likely to move about ${row.expectedSwing.toFixed(1)}% over 5 trading days. `
          + `Usual for this share: ${row.usualSwing.toFixed(1)}%. This is about size, not direction.`,
        payload: { ticker: stock.ticker },
      },
    });
    notificationQueue.add({ notificationId: notification.id }).catch((err) => {
      logger.warn('[Signals] Notification queue unavailable', { error: err.message });
    });
  }
}

/**
 * Run ML /predict for every stock, persist Signal rows, emit socket events.
 * Used by the Bull signal worker.
 */
async function refreshAllSignals() {
  const stocks = await prisma.stock.findMany({ where: { price: { gt: 0 } }, select: { id: true, ticker: true } });
  let updated = 0;
  let failed = 0;

  for (const stock of stocks) {
    try {
      const previous = await prisma.signal.findFirst({
        where: { stockId: stock.id, source: { in: ['model', 'no_signal'] } },
        orderBy: { createdAt: 'desc' },
        select: { swingLevel: true },
      });
      let data;
      try {
        ({ data } = await internalPost(
          `${ML_URL}/predict`,
          { ticker: stock.ticker },
          { timeout: PREDICT_TIMEOUT_MS }
        ));
      } catch (err) {
        // 422: the history cannot support a prediction, so the old one must go. Anything else keeps it.
        if (err.response?.status === 422) {
          await replaceSignal(stock.id, {
            source: 'no_signal',
            verdict: 'NONE',
            confidence: 0,
            reasoning: err.response.data?.error || 'No signal',
            swingLevel: previous?.swingLevel ?? null, // so the next alert still needs a real change
          });
        }
        throw err;
      }

      const row = modelRow(data);
      await replaceSignal(stock.id, { ...row, ...(await communityVotes(stock.id)) });

      // Only a change to wild: a first prediction has nothing to change from.
      if (row.swingLevel === 'wild' && previous?.swingLevel && previous.swingLevel !== 'wild') {
        await notifyWatchers(stock, row).catch((err) => {
          logger.warn('[Signals] Watchlist notification failed', { error: err.message });
        });
      }

      updated += 1;
      logger.info('[Signals] Saved', { ticker: stock.ticker, level: row.swingLevel });
      await sleep(STOCK_DELAY_MS);
    } catch (err) {
      failed += 1;
      logger.warn('[Signals] Predict failed', { ticker: stock.ticker, error: err.message });
    }
  }

  if (global.io) {
    global.io.emit('signals:refreshed', { updated, failed, total: stocks.length });
  }

  return { success: true, count: stocks.length, updated, failed };
}

module.exports = { refreshAllSignals };
