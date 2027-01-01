process.env.JWT_SECRET = 'test_secret_for_ci_only_not_production';

jest.mock('@prisma/client', () => {
  const model = (...methods) => Object.fromEntries(methods.map((m) => [m, jest.fn()]));
  const client = {
    user: model('updateMany'),
    stock: model('findUnique', 'findMany'),
    stockHistory: model('findFirst', 'findMany', 'count'),
    communityCall: model('create', 'findUnique', 'findMany', 'updateMany', 'groupBy'),
    callBacking: model('createMany', 'deleteMany', 'count', 'findMany'),
  };
  client.$transaction = jest.fn((work) => work(client));
  return { PrismaClient: jest.fn(() => client) };
});
jest.mock('bull', () => jest.fn(() => ({ add: jest.fn(), process: jest.fn(), on: jest.fn() })));
jest.mock('../src/utils/logger', () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn() }));

const request = require('supertest');
const jwt = require('jsonwebtoken');
const { PrismaClient } = require('@prisma/client');
const app = require('../src/app');
const { scoreCall, scoreOpenCalls } = require('../src/services/callService');
const { marketDate, DAY_MS } = require('../src/utils/marketClock');

const prisma = new PrismaClient();
const tokenFor = (userId) => ({ Authorization: `Bearer ${jwt.sign({ userId }, process.env.JWT_SECRET)}` });
const me = tokenFor('u1');
const ID = '4f8c1a2e-9b7d-4c3a-8e21-5d6f7a8b9c0d';
const STOCK = '7a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d';
const REASON = 'Results were strong and the price held up.';

const day = (n) => new Date(Date.UTC(2026, 9, n));
// Gaps stand for weekends and holidays: scoring counts bars, not calendar days.
const bars = (closes) => closes.map((close, i) => ({ date: day([1, 2, 5, 6, 12, 20, 21][i]), close }));
const call = (direction) => ({ direction, barDate: day(1), entryPrice: 100 });

beforeEach(() => {
  jest.resetAllMocks();
  prisma.user.updateMany.mockResolvedValue({ count: 0 });
  prisma.$transaction.mockImplementation((work) => work(prisma));
});

describe('scoreCall', () => {
  it('is null with fewer than 5 bars after barDate', () => {
    expect(scoreCall(call('BUY'), bars([100, 101, 102, 103, 104]))).toBeNull();
  });

  it('uses the close of the 5th bar after barDate', () => {
    expect(scoreCall(call('BUY'), bars([100, 90, 90, 90, 90, 110, 50]))).toEqual({ returnPct: 10, correct: true });
  });

  it.each([
    ['BUY', 101.5, false], ['BUY', 101.51, true], ['BUY', 90, false],
    ['SELL', 98.5, false], ['SELL', 98.49, true], ['SELL', 110, false],
  ])('%s closing at %d is correct: %s (the 1.5%% line is strict)', (direction, close, correct) => {
    expect(scoreCall(call(direction), bars([100, 100, 100, 100, 100, close])).correct).toBe(correct);
  });

  it('measures within the stored series, so a split that rewrites history does not count as a move', () => {
    expect(scoreCall(call('SELL'), bars([50, 50, 50, 50, 50, 50]))).toEqual({ returnPct: 0, correct: false });
  });

  it('is null when the barDate bar is no longer stored', () => {
    expect(scoreCall({ ...call('BUY'), barDate: day(3) }, bars([100, 101, 102, 103, 104, 105, 106]))).toBeNull();
  });
});

describe('scoring job', () => {
  const open = { id: 'c1', stockId: STOCK, ...call('BUY') };

  it('reads no bar after the market date and leaves a young call open', async () => {
    prisma.communityCall.findMany.mockResolvedValue([open]);
    prisma.stockHistory.findMany.mockResolvedValue(bars([100, 101]));
    expect(await scoreOpenCalls()).toBe(0);
    expect(prisma.stockHistory.findMany.mock.calls[0][0].where.date).toEqual({ gte: day(1), lte: marketDate() });
    expect(prisma.communityCall.updateMany).not.toHaveBeenCalled();
  });

  /** `stored` is the stock's history at the time of the run. */
  const history = (stored) => {
    const match = ({ date }) => (d) => (date instanceof Date
      ? +d.date === +date
      : (!date.gt || d.date > date.gt) && (!date.gte || d.date >= date.gte));
    prisma.stockHistory.findMany.mockImplementation(async ({ where, take }) => stored.filter(match(where)).slice(0, take));
    prisma.stockHistory.count.mockImplementation(async ({ where }) => stored.filter(match(where)).length);
  };
  const series = (length) => Array.from({ length }, (_, i) => ({ date: day(i + 1), close: 100 + i }));

  it.each([[9, false], [10, true]])('with the barDate bar gone and %d later bars, voids: %s', async (later, voided) => {
    prisma.communityCall.findMany.mockResolvedValue([open]);
    history(series(later + 1).slice(1));
    expect(await scoreOpenCalls()).toBe(0);
    expect(prisma.communityCall.updateMany.mock.calls).toEqual(voided
      ? [[{ where: { id: 'c1', status: 'open' }, data: { status: 'void' } }]] : []);
  });

  it('scores a call whose barDate bar was missing for a while and came back', async () => {
    prisma.communityCall.findMany.mockResolvedValue([open]);
    prisma.communityCall.updateMany.mockResolvedValue({ count: 1 });
    history(series(8).slice(1));
    expect(await scoreOpenCalls()).toBe(0);
    history(series(8));
    expect(await scoreOpenCalls()).toBe(1);
    expect(prisma.communityCall.updateMany.mock.calls[0][0].data).toEqual({ status: 'scored', returnPct: 5, correct: true });
  });

  it('scores a call once when two runs overlap', async () => {
    let status = 'open';
    prisma.communityCall.findMany.mockResolvedValue([open]); // both runs read it as open
    prisma.stockHistory.findMany.mockResolvedValue(bars([100, 100, 100, 100, 100, 103]));
    prisma.communityCall.updateMany.mockImplementation(async ({ where, data }) => {
      if (where.status !== status) return { count: 0 };
      status = data.status;
      return { count: 1 };
    });
    const counts = await Promise.all([scoreOpenCalls(), scoreOpenCalls()]);
    expect(counts[0] + counts[1]).toBe(1);
    expect(prisma.communityCall.updateMany).toHaveBeenCalledWith({
      where: { id: 'c1', status: 'open' }, data: { status: 'scored', returnPct: 3, correct: true },
    });
  });
});

describe('POST /api/calls', () => {
  const post = (body, headers = me) => request(app).post('/api/calls').set(headers).send(body);
  const body = { stockId: STOCK, direction: 'BUY', reason: REASON };
  const lastBar = { date: marketDate(), close: 250 };

  beforeEach(() => {
    prisma.stock.findUnique.mockResolvedValue({ id: STOCK, displayTicker: 'TCS' });
    prisma.stockHistory.findFirst.mockResolvedValue(lastBar);
    prisma.communityCall.create.mockImplementation(async ({ data }) => ({ id: ID, ...data }));
  });

  it('needs sign-in', async () => {
    expect((await request(app).post('/api/calls').send(body)).status).toBe(401);
  });

  it('takes the date and price from the newest visible bar, never from the client', async () => {
    const res = await post({ ...body, reason: `  ${REASON}  `, entryPrice: 1, barDate: '2030-01-01' }, tokenFor('a'));
    expect(res.status).toBe(201);
    expect(prisma.stockHistory.findFirst).toHaveBeenCalledWith({
      where: { stockId: STOCK, date: { lte: marketDate() } }, orderBy: { date: 'desc' },
    });
    expect(prisma.communityCall.create.mock.calls[0][0].data).toEqual({
      userId: 'a', stockId: STOCK, direction: 'BUY', reason: REASON, barDate: lastBar.date, entryPrice: 250,
    });
  });

  it.each([
    [{ reason: `   ${'x'.repeat(19)}   ` }], [{ reason: 'x'.repeat(501) }], [{ reason: undefined }],
    [{ direction: 'HOLD' }], [{ stockId: 'nope' }],
  ])('refuses %j', async (bad) => {
    expect((await post({ ...body, ...bad }, tokenFor('b'))).status).toBe(400);
    expect(prisma.communityCall.create).not.toHaveBeenCalled();
  });

  it('refuses a stock with no recent price', async () => {
    prisma.stockHistory.findFirst.mockResolvedValue({ date: new Date(marketDate() - 11 * DAY_MS), close: 250 });
    expect((await post(body, tokenFor('c'))).status).toBe(400);
  });

  it('lets one of two calls posted at the same moment through, and answers the other 409', async () => {
    let taken = false; // the partial unique index
    prisma.communityCall.create.mockImplementation(async ({ data }) => {
      if (taken) throw Object.assign(new Error('unique'), { code: 'P2002' });
      taken = true;
      return { id: ID, ...data };
    });
    const res = await Promise.all([post(body, tokenFor('d')), post(body, tokenFor('d'))]);
    expect(res.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(res.find((r) => r.status === 409).body.error).toMatch(/already have an open call/);
  });
});

describe('backing', () => {
  const back = (method, headers = me) => request(app)[method](`/api/calls/${ID}/back`).set(headers);
  const theirs = { userId: 'u2', stockId: STOCK, barDate: day(1), status: 'open' };

  beforeEach(() => {
    prisma.communityCall.findUnique.mockResolvedValue(theirs);
    prisma.communityCall.updateMany.mockResolvedValue({ count: 1 });
    prisma.stockHistory.count.mockResolvedValue(0);
    prisma.callBacking.count.mockResolvedValue(1);
  });

  it('needs sign-in', async () => {
    expect((await request(app).put(`/api/calls/${ID}/back`)).status).toBe(401);
  });

  it('turns on and off, the same when repeated', async () => {
    for (const method of ['put', 'put']) {
      expect((await back(method)).body).toEqual({ backed: true, backers: 1 });
    }
    expect(prisma.callBacking.createMany).toHaveBeenCalledWith({ data: [{ callId: ID, userId: 'u1' }], skipDuplicates: true });
    prisma.callBacking.count.mockResolvedValue(0);
    for (const method of ['delete', 'delete']) {
      expect((await back(method)).body).toEqual({ backed: false, backers: 0 });
    }
    expect(prisma.callBacking.deleteMany).toHaveBeenCalledWith({ where: { callId: ID, userId: 'u1' } });
  });

  it.each(['put', 'delete'])('%s on your own call is 403', async (method) => {
    expect((await back(method, tokenFor('u2'))).status).toBe(403);
    expect(prisma.callBacking.createMany).not.toHaveBeenCalled();
  });

  it.each([
    ['scored', () => prisma.communityCall.findUnique.mockResolvedValue({ ...theirs, status: 'scored' })],
    ['scored while the request runs', () => prisma.communityCall.updateMany.mockResolvedValue({ count: 0 })],
    ['due, its result stored but not yet scored', () => prisma.stockHistory.count.mockResolvedValue(5)],
  ])('is closed once the call is %s', async (_name, arrange) => {
    arrange();
    for (const method of ['put', 'delete']) expect((await back(method)).status).toBe(409);
    expect(prisma.callBacking.createMany).not.toHaveBeenCalled();
    expect(prisma.callBacking.deleteMany).not.toHaveBeenCalled();
  });

  it('answers 404 for an unknown call', async () => {
    prisma.communityCall.findUnique.mockResolvedValue(null);
    expect((await back('put')).status).toBe(404);
  });
});

describe('GET /api/calls', () => {
  const row = {
    id: ID, userId: 'u2', direction: 'BUY', reason: REASON, barDate: day(1), entryPrice: 100, status: 'open',
    returnPct: null, correct: null, createdAt: new Date(),
    user: { username: 'asha' }, stock: { ticker: 'TCS.NS', displayTicker: 'TCS', name: 'TCS' },
    _count: { backings: 2 }, backings: [{ id: 'b1' }],
  };

  beforeEach(() => {
    prisma.communityCall.findMany.mockImplementation(async ({ where }) => (where.status === 'open' ? [row] : []));
    prisma.communityCall.groupBy.mockImplementation(async ({ by }) => (by.includes('stockId')
      ? [{ stockId: STOCK, direction: 'BUY', _count: { _all: 4 } }, { stockId: STOCK, direction: 'SELL', _count: { _all: 1 } }]
      : [{ userId: 'u2', correct: true, _count: { _all: 3 } }, { userId: 'u2', correct: false, _count: { _all: 4 } }]));
    prisma.stock.findMany.mockResolvedValue([{ id: STOCK, ticker: 'TCS.NS', displayTicker: 'TCS' }]);
  });

  it('adds the viewer\'s own open call when it is not among the most backed', async () => {
    const own = { ...row, id: 'own', userId: 'u1', _count: { backings: 0 }, backings: [] };
    prisma.communityCall.findMany.mockImplementation(async ({ where }) => {
      if (where.status !== 'open') return [];
      return where.userId ? [own] : [row];
    });
    const res = await request(app).get('/api/calls').set(me);
    expect(res.body.open.map((c) => [c.id, c.isOwn])).toEqual([[ID, false], ['own', true]]);
  });

  it('shows the forum name and plain counts, and nothing that ties the author to the trade feed', async () => {
    const res = await request(app).get('/api/calls').set(me);
    expect(res.status).toBe(200);
    expect(res.body.open).toEqual([{
      id: ID, direction: 'BUY', reason: REASON, barDate: day(1).toISOString(), entryPrice: 100, status: 'open',
      returnPct: null, correct: null, ticker: 'TCS.NS', displayTicker: 'TCS', stockName: 'TCS',
      author: 'asha', record: { right: 3, total: 7 }, backers: 2, backed: true, isOwn: false,
    }]);
    expect(res.body.consensus).toEqual([{ stockId: STOCK, ticker: 'TCS.NS', displayTicker: 'TCS', buy: 4, sell: 1 }]);
    expect(JSON.stringify(res.body)).not.toMatch(/u2|createdAt|Trader #/);
    expect(prisma.communityCall.findMany.mock.calls[0][0].orderBy[0]).toEqual({ backings: { _count: 'desc' } });
  });
});
