jest.mock('@prisma/client', () => {
  const client = {
    $transaction: jest.fn(),
    stock: { findUnique: jest.fn() },
    feedEvent: { create: jest.fn() },
    notification: { create: jest.fn() },
  };
  return { PrismaClient: jest.fn(() => client) };
});
jest.mock('bull', () => {
  const queue = { add: jest.fn() };
  return jest.fn(() => queue);
});
jest.mock('../src/utils/logger', () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn() }));

const { PrismaClient } = require('@prisma/client');
const Queue = require('bull');
const logger = require('../src/utils/logger');
const { applyTrade } = require('../src/services/tradeService');
const { executeTrade } = require('../src/controllers/tradesController');

const prisma = new PrismaClient();
const queue = new Queue();
const { marketDate, dayString } = require('../src/utils/marketClock');
const stock = { id: 's1', price: 100, displayTicker: 'ABC', name: 'Abc', lastUpdated: marketDate() };

function fakeTx({ count = 1, holding = null, balance = 500 } = {}) {
  return {
    user: {
      updateMany: jest.fn().mockResolvedValue({ count }),
      findUnique: jest.fn().mockResolvedValue({ virtualBalance: balance }),
    },
    portfolioHolding: {
      findUnique: jest.fn().mockResolvedValue(holding),
      create: jest.fn(({ data }) => data),
      update: jest.fn(({ data }) => data),
      delete: jest.fn(),
    },
    trade: { create: jest.fn(({ data }) => ({ id: 't1', ...data })) },
  };
}

describe('applyTrade', () => {
  const args = { userId: 'u1', stock, quantity: 2 };

  it('refuses a BUY the balance cannot cover and writes nothing', async () => {
    const tx = fakeTx({ count: 0 });
    await expect(applyTrade(tx, { ...args, side: 'BUY' })).rejects.toThrow('Insufficient balance');
    expect(tx.user.updateMany).toHaveBeenCalledWith({
      where: { id: 'u1', virtualBalance: { gte: 200 } },
      data: { virtualBalance: { decrement: 200 } },
    });
    expect(tx.portfolioHolding.create).not.toHaveBeenCalled();
    expect(tx.trade.create).not.toHaveBeenCalled();
  });

  it('refuses a SELL above the held quantity', async () => {
    const tx = fakeTx({ holding: { id: 'h1', totalQuantity: 1, averageCost: 90 } });
    await expect(applyTrade(tx, { ...args, side: 'SELL' })).rejects.toThrow('Insufficient holding quantity');
    expect(tx.portfolioHolding.update).not.toHaveBeenCalled();
    expect(tx.portfolioHolding.delete).not.toHaveBeenCalled();
    expect(tx.trade.create).not.toHaveBeenCalled();
  });

  it('locks the user row before reading the holding, and returns the balance read afterwards', async () => {
    const tx = fakeTx({ holding: { id: 'h1', totalQuantity: 2, averageCost: 90 }, balance: 777 });
    const result = await applyTrade(tx, { ...args, side: 'SELL' });
    expect(tx.user.updateMany.mock.invocationCallOrder[0])
      .toBeLessThan(tx.portfolioHolding.findUnique.mock.invocationCallOrder[0]);
    expect(result).toMatchObject({ holding: null, newBalance: 777 });
  });

  it('averages the cost on a BUY and stores the optional fields', async () => {
    const tx = fakeTx({ holding: { id: 'h1', totalQuantity: 2, averageCost: 50 } });
    const result = await applyTrade(tx, { ...args, side: 'BUY', reason: 'why', parentTradeId: 'p1' });
    expect(result.holding).toEqual({ totalQuantity: 4, averageCost: 75 });
    expect(result.trade).toMatchObject({ totalValue: 200, reason: 'why', parentTradeId: 'p1' });
  });
});

describe('executeTrade', () => {
  const run = async (body) => {
    const res = { status: jest.fn().mockReturnThis(), json: jest.fn() };
    await executeTrade({ user: { userId: 'u1' }, body: { stockId: 's1', side: 'BUY', quantity: 2, ...body } }, res);
    return res;
  };

  beforeEach(() => {
    jest.clearAllMocks();
    prisma.stock.findUnique.mockResolvedValue(stock);
    prisma.$transaction.mockImplementation((fn) => fn(fakeTx()));
    prisma.feedEvent.create.mockResolvedValue({ id: 'f1', userId: 'u1' });
    prisma.notification.create.mockResolvedValue({ id: 'n1' });
    queue.add.mockResolvedValue({});
  });

  it.each([
    [{ quantity: 1000001 }],
    [{ reason: 5 }],
    [{ reason: 'x'.repeat(281) }],
    [{ stockId: 7 }],
  ])('refuses bad input %#', async (body) => {
    const res = await run(body);
    expect(res.status).toHaveBeenCalledWith(400);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it.each([0, -1, NaN, Infinity, null])('refuses a stock priced %p', async (price) => {
    prisma.stock.findUnique.mockResolvedValue({ ...stock, price });
    const res = await run();
    expect(res.status).toHaveBeenCalledWith(400);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('refuses to BUY, but not SELL, when the last bar is over 10 days before the market date', async () => {
    prisma.stock.findUnique.mockResolvedValue({ ...stock, lastUpdated: new Date('2020-01-01T00:00:00Z') });
    const bought = await run();
    expect(bought.status).toHaveBeenCalledWith(400);
    expect(prisma.$transaction).not.toHaveBeenCalled();
    await run({ side: 'SELL' });
    expect(prisma.$transaction).toHaveBeenCalled();
  });

  it.each([
    ['a wall-clock time, as a live quote left it', new Date(marketDate().getTime() + 3600000)],
    ['today', new Date()],
    ['a bar date after the market date', new Date(marketDate().getTime() + 86400000)],
    ['nothing', null],
  ])('refuses to trade a stock whose lastUpdated is %s', async (_label, lastUpdated) => {
    prisma.stock.findUnique.mockResolvedValue({ ...stock, lastUpdated });
    for (const side of ['BUY', 'SELL']) {
      const res = await run({ side });
      expect(res.status).toHaveBeenCalledWith(400);
    }
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('returns an expected refusal as 400 with its text', async () => {
    prisma.$transaction.mockImplementation((fn) => fn(fakeTx({ count: 0 })));
    const res = await run();
    expect(res.status).toHaveBeenCalledWith(400);
    expect(res.json).toHaveBeenCalledWith({ error: 'Insufficient balance' });
  });

  it('hides database error text behind a 500', async () => {
    prisma.$transaction.mockRejectedValue(new Error('relation "Trade" does not exist'));
    const res = await run();
    expect(res.status).toHaveBeenCalledWith(500);
    expect(res.json.mock.calls[0][0].error).not.toMatch(/relation/);
    expect(logger.error).toHaveBeenCalled();
  });

  it('still reports success when everything after the commit fails', async () => {
    prisma.feedEvent.create.mockRejectedValue(new Error('feed down'));
    queue.add.mockRejectedValue(new Error('redis down'));
    const res = await run();
    await new Promise(setImmediate);
    expect(res.status).not.toHaveBeenCalled();
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
      newBalance: 500, marketDate: dayString(stock.lastUpdated),
    }));
    expect(prisma.notification.create).toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalledTimes(2);
  });
});
