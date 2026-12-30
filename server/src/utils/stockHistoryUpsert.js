const prisma = require('./prisma');

/**
 * Replace the stored bars for the fetched days, in one transaction.
 * @param {string} stockId
 * @param {{ date: Date, open: number, high: number, low: number, close: number, volume: number }[]} bars
 */
async function upsertDailyHistory(stockId, bars) {
  if (!stockId || !bars?.length) return 0;
  await prisma.$transaction([
    prisma.stockHistory.deleteMany({ where: { stockId, date: { in: bars.map((b) => b.date) } } }),
    prisma.stockHistory.createMany({ data: bars.map((b) => ({ stockId, ...b })), skipDuplicates: true }),
  ]);
  return bars.length;
}

module.exports = { upsertDailyHistory };
