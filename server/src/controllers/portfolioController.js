const prisma = require('../utils/prisma');
const { holdingPrice } = require('../utils/userStats');
const logger = require('../utils/logger');

const { mlBaseUrl, internalPost } = require('../utils/serviceUrls');
const ML_URL = mlBaseUrl();

exports.getPortfolio = async (req, res) => {
  try {
    const userId = req.user.userId;

    const [user, holdings] = await Promise.all([
      prisma.user.findUnique({
        where: { id: userId },
        select: { virtualBalance: true },
      }),
      prisma.portfolioHolding.findMany({
        where: { userId },
        include: { stock: true },
      }),
    ]);

    if (!user) {
      return res.status(404).json({ error: 'User not found' });
    }

    const enriched = holdings
      .filter((h) => h.stock)
      .map((h) => {
        // With no price the holding counts at cost in the totals, and shows no price or profit.
        const price = holdingPrice(h);
        const hasPrice = h.stock.price > 0;
        const pnl = hasPrice ? (price - h.averageCost) * h.totalQuantity : null;
        const pnlPct = hasPrice && h.averageCost > 0
          ? ((price - h.averageCost) / h.averageCost) * 100
          : hasPrice ? 0 : null;
        return {
          id: h.id,
          ticker: h.stock.ticker,
          displayTicker: h.stock.displayTicker,
          name: h.stock.name,
          sector: h.stock.sector,
          qty: h.totalQuantity,
          avg: h.averageCost,
          ltp: hasPrice ? price : null,
          currentValue: h.totalQuantity * price,
          pnl,
          pnlPct,
          stockId: h.stockId,
        };
      });

    const totalValue = enriched.reduce((sum, h) => sum + h.currentValue, 0);
    const totalPnl = enriched.reduce((sum, h) => sum + (h.pnl ?? 0), 0);

    res.json({
      balance: user.virtualBalance,
      holdings: enriched,
      totalValue,
      totalPnl,
      totalInvested: totalValue - totalPnl,
    });
  } catch (error) {
    logger.error('getPortfolio error', { error: error.message });
    res.status(500).json({ error: 'Failed to fetch portfolio' });
  }
};

exports.optimizePortfolio = async (req, res) => {
  try {
    const userId = req.user.userId;

    const holdings = await prisma.portfolioHolding.findMany({
      where: { userId },
      include: { stock: true }
    });

    if (holdings.length === 0) {
      return res.json({ optimizedPortfolio: [], mode: 'no_holdings' });
    }

    const totalValue = holdings.reduce((sum, h) => sum + h.totalQuantity * holdingPrice(h), 0);
    const holdingsForML = holdings.map((h) => ({
      ticker: h.stock.ticker,
      currentAlloc: totalValue > 0 ? (h.totalQuantity * holdingPrice(h) / totalValue) * 100 : 0,
    }));

    const mlResponse = await internalPost(
      `${ML_URL}/optimize`,
      { holdings: holdingsForML },
      { timeout: 120000 },
    );

    if (mlResponse.status >= 400) {
      return res.status(mlResponse.status).json(mlResponse.data);
    }
    res.json(mlResponse.data);
  } catch (error) {
    const status = error.response?.status || 500;
    const payload = error.response?.data || { error: 'We could not work out a mix right now.' };
    logger.error('optimizePortfolio error', { error: error.message, status, payload });
    res.status(status).json(payload);
  }
};
