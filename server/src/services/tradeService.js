/** A refusal whose message is safe to show the user. */
class TradeRefused extends Error {}

/**
 * Move money, holding and trade rows for one order. Must run inside a transaction.
 * The first write is to the user row: its lock makes one user's trades run in turn,
 * so the holding read after it cannot be stale.
 */
async function applyTrade(tx, { userId, stock, side, quantity, reason, parentTradeId }) {
  const totalValue = stock.price * quantity;
  const buying = side === 'BUY';

  const { count } = await tx.user.updateMany({
    where: buying ? { id: userId, virtualBalance: { gte: totalValue } } : { id: userId },
    data: { virtualBalance: { [buying ? 'decrement' : 'increment']: totalValue } },
  });
  if (count === 0) throw new TradeRefused(buying ? 'Insufficient balance' : 'User not found');

  let holding = await tx.portfolioHolding.findUnique({
    where: { userId_stockId: { userId, stockId: stock.id } },
  });

  if (buying) {
    if (holding) {
      const totalQuantity = holding.totalQuantity + quantity;
      const averageCost = ((holding.totalQuantity * holding.averageCost) + totalValue) / totalQuantity;
      holding = await tx.portfolioHolding.update({
        where: { id: holding.id },
        data: { totalQuantity, averageCost },
      });
    } else {
      holding = await tx.portfolioHolding.create({
        data: { userId, stockId: stock.id, totalQuantity: quantity, averageCost: stock.price },
      });
    }
  } else {
    // Throwing rolls the balance increment back.
    if (!holding || holding.totalQuantity < quantity) {
      throw new TradeRefused('Insufficient holding quantity');
    }
    const totalQuantity = holding.totalQuantity - quantity;
    if (totalQuantity === 0) {
      await tx.portfolioHolding.delete({ where: { id: holding.id } });
      holding = null;
    } else {
      holding = await tx.portfolioHolding.update({
        where: { id: holding.id },
        data: { totalQuantity },
      });
    }
  }

  const trade = await tx.trade.create({
    data: {
      userId,
      stockId: stock.id,
      side,
      quantity,
      executionPrice: stock.price,
      totalValue,
      reason: reason || null,
      parentTradeId: parentTradeId || null,
    },
  });

  const { virtualBalance } = await tx.user.findUnique({
    where: { id: userId },
    select: { virtualBalance: true },
  });

  return { trade, holding, newBalance: virtualBalance };
}

module.exports = { applyTrade, TradeRefused };
