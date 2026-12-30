const prisma = require('../utils/prisma');
const logger = require('../utils/logger');
const { notificationQueue } = require('../jobs/index');
const { sanitizeFeedEvent } = require('../utils/feedAnonymize');
const { applyTrade, TradeRefused } = require('../services/tradeService');
const { marketDate, dayString, isStale, isBarDate } = require('../utils/marketClock');

const MAX_QUANTITY = 1000000;
const MAX_REASON_LENGTH = 280;

exports.executeTrade = async (req, res) => {
  try {
    const { stockId, side, quantity, reason, parentTradeId } = req.body || {};
    const userId = req.user.userId;

    if (!['BUY', 'SELL'].includes(side)) {
      return res.status(400).json({ error: 'side must be BUY or SELL' });
    }
    if (!Number.isInteger(quantity) || quantity <= 0) {
      return res.status(400).json({ error: 'quantity must be a positive integer' });
    }

    if (quantity > MAX_QUANTITY) {
      return res.status(400).json({ error: 'quantity cannot be more than 10,00,000' });
    }
    if (reason != null && typeof reason !== 'string') {
      return res.status(400).json({ error: 'reason must be text' });
    }
    if (reason && reason.length > MAX_REASON_LENGTH) {
      return res.status(400).json({ error: `Reason is too long. Keep it to ${MAX_REASON_LENGTH} characters or fewer.` });
    }
    if (typeof stockId !== 'string') {
      return res.status(400).json({ error: 'stockId is required' });
    }

    const stock = await prisma.stock.findUnique({ where: { id: stockId } });
    if (!stock) return res.status(404).json({ error: 'Stock not found' });
    // The price must be a stored close: a bar date, not the wall-clock time of a live quote.
    const priced = stock.lastUpdated && isBarDate(stock.lastUpdated) && stock.lastUpdated <= marketDate();
    if (!priced || !Number.isFinite(stock.price) || stock.price <= 0) {
      return res.status(400).json({ error: 'This stock has no valid price right now' });
    }
    // lastUpdated is the date of the last stored bar. Holders can still sell at that price.
    if (side === 'BUY' && isStale(stock.lastUpdated)) {
      return res.status(400).json({ error: `${stock.displayTicker} has no recent price, so it cannot be bought.` });
    }

    const result = await prisma.$transaction((tx) =>
      applyTrade(tx, { userId, stock, side, quantity, reason, parentTradeId }));

    // The trade is committed. Nothing below may report it as failed, or the user retries and trades twice.
    try {
      // Create anonymized feed event
      const feedEvent = await prisma.feedEvent.create({
        data: {
          userId,
          type: 'trade',
          refId: result.trade.id,
          payload: {
            side,
            quantity,
            ticker: stock.displayTicker,
            stockName: stock.name,
            price: stock.price,
            reason: reason || null,
          },
          isPublic: true,
        }
      });

      if (global.io) {
        global.io.emit('feed:new', sanitizeFeedEvent(feedEvent, null));
      }
    } catch (feedErr) {
      logger.warn('Failed to publish trade to the feed', { error: feedErr.message });
    }

    // Create a notification for the user confirming the trade
    try {
      const notification = await prisma.notification.create({
        data: {
          userId,
          type: 'trade_alert',
          title: `${side} ${quantity} ${stock.displayTicker}`,
          body: `Your ${side.toLowerCase()} order for ${quantity} shares of ${stock.displayTicker} at ₹${stock.price.toFixed(2)} was executed.`,
        },
      });
      notificationQueue.add({ notificationId: notification.id }).catch((err) => {
        logger.warn('Failed to queue trade notification', { error: err.message });
      });
    } catch (notifErr) {
      logger.warn('Failed to create trade notification', { error: notifErr.message });
    }

    logger.info('Trade executed', { userId, stockId, side, quantity });
    res.json({ ...result, marketDate: dayString(stock.lastUpdated) });
  } catch (error) {
    if (error instanceof TradeRefused) {
      return res.status(400).json({ error: error.message });
    }
    logger.error('executeTrade error', { error: error.message });
    res.status(500).json({ error: 'Something went wrong. Please check your portfolio before trying again.' });
  }
};

exports.getTradeHistory = async (req, res) => {
  try {
    const trades = await prisma.trade.findMany({
      where: { userId: req.user.userId },
      include: { stock: { select: { ticker: true, displayTicker: true, name: true, price: true } } },
      orderBy: { timestamp: 'desc' }
    });
    res.json(trades);
  } catch (error) {
    logger.error('getTradeHistory error', { error: error.message });
    res.status(500).json({ error: 'Failed to fetch trades' });
  }
};

exports.copyTrade = async (req, res) => {
  try {
    const { tradeId } = req.params;
    const userId = req.user.userId;

    const sourceTrade = await prisma.trade.findUnique({
      where: { id: tradeId },
      include: { stock: true }
    });

    if (!sourceTrade) return res.status(404).json({ error: 'Trade not found' });

    // Execute the same trade as the current user
    req.body = {
      stockId: sourceTrade.stockId,
      side: sourceTrade.side,
      quantity: sourceTrade.quantity,
      reason: `Copied from trade by community member`,
      parentTradeId: tradeId,
    };

    return exports.executeTrade(req, res);
  } catch (error) {
    logger.error('copyTrade error', { error: error.message });
    res.status(500).json({ error: 'Failed to copy trade' });
  }
};
