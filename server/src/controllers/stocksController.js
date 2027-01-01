const prisma = require('../utils/prisma');
const logger = require('../utils/logger');
const { fetchHistoryForRange } = require('../utils/stockHistoryRange');

const SPARK_DAYS = 45; // calendar days, about a month of market days

/** The last month of closes for each share, oldest first. */
async function recentCloses(stockIds) {
  const newest = await prisma.stockHistory.findFirst({ where: { stockId: { in: stockIds } }, orderBy: { date: 'desc' }, select: { date: true } });
  if (!newest) return {};
  const rows = await prisma.stockHistory.findMany({
    where: { stockId: { in: stockIds }, date: { gte: new Date(newest.date.getTime() - SPARK_DAYS * 86400000) } },
    orderBy: { date: 'asc' },
    select: { stockId: true, close: true },
  });
  const closes = {};
  for (const r of rows) (closes[r.stockId] ??= []).push(r.close);
  return closes;
}

exports.getAllStocks = async (req, res) => {
  try {
    const stocks = await prisma.stock.findMany({
      where: { price: { gt: 0 } }, // no price yet, so not listed
      orderBy: { changePct: 'desc' },
      take: 50,
      include: {
        signals: {
          where: { source: { in: ['model', 'no_signal'] } }, // older rows were never the model's
          orderBy: { createdAt: 'desc' },
          take: 1,
        }
      }
    });

    const closes = await recentCloses(stocks.map((s) => s.id));
    const result = stocks.map((s) => ({
      ...s,
      spark: closes[s.id] ?? [],
      latestSignal: s.signals[0] || null,
      signals: undefined,
    }));

    res.json(result);
  } catch (error) {
    logger.error('getAllStocks error', { error: error.message });
    res.status(500).json({ error: 'Failed to fetch stocks' });
  }
};

exports.getStock = async (req, res) => {
  try {
    const { ticker } = req.params;

    const stock = await prisma.stock.findUnique({ where: { ticker } });
    if (!stock || !(stock.price > 0)) return res.status(404).json({ error: 'Stock not found' });

    const { history, range } = await fetchHistoryForRange(stock.id, req.query.range);

    const latestSignal = await prisma.signal.findFirst({
      where: { stockId: stock.id, source: { in: ['model', 'no_signal'] } },
      orderBy: { createdAt: 'desc' },
    });

    res.set('Cache-Control', 'no-store');
    res.json({
      ...stock,
      history,
      historyRange: range,
      latestSignal,
    });
  } catch (error) {
    logger.error('getStock error', { error: error.message });
    res.status(500).json({ error: 'Failed to fetch stock' });
  }
};

exports.getStockByTicker = async (req, res) => {
  const { ticker } = req.params;
  req.params.ticker = decodeURIComponent(ticker);
  return exports.getStock(req, res);
};
