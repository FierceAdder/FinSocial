process.env.JWT_SECRET = 'test_secret_for_ci_only_not_production';

jest.mock('@prisma/client', () => {
  const model = (...methods) => Object.fromEntries(methods.map((m) => [m, jest.fn()]));
  const client = {
    user: model('findUnique', 'updateMany'),
    stock: model('findMany'),
    stockHistory: model('count', 'findMany'),
    replayRound: model('findUnique', 'findFirst', 'create'),
    roundCall: model('findUnique', 'findMany', 'create', 'groupBy'),
    oosPrediction: model('findFirst'),
  };
  return { PrismaClient: jest.fn(() => client) };
});
jest.mock('bull', () => jest.fn(() => ({ add: jest.fn(), process: jest.fn(), on: jest.fn() })));
jest.mock('../src/utils/logger', () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn() }));

const request = require('supertest');
const jwt = require('jsonwebtoken');
const { PrismaClient } = require('@prisma/client');
const app = require('../src/app');
const { isUsableWindow, createRound, scoreCalls } = require('../src/services/roundService');
const { marketDate, DAY_MS } = require('../src/utils/marketClock');

const prisma = new PrismaClient();
const auth = { Authorization: `Bearer ${jwt.sign({ userId: 'u1' }, process.env.JWT_SECRET)}` };
const get = (path) => request(app).get(`/api/rounds${path}`).set(auth);
const post = (path, body) => request(app).post(`/api/rounds${path}`).set(auth).send(body);

const ID = '4f8c1a2e-9b7d-4c3a-8e21-5d6f7a8b9c0d';
const bar = (i) => ({ i, o: 100, h: 101, l: 99, c: 100, v: 1 });
const round = {
  id: ID,
  stockId: 'stock-secret',
  cutDate: new Date('2021-03-15'),
  bars: Array.from({ length: 90 }, (_, i) => bar(i)),
  outcomeBars: [90, 91, 92, 93, 94].map(bar),
  returnPct: 3.21,
  outcome: 'UP',
  createdAt: new Date('2026-12-30'),
  stock: { ticker: 'TCS.NS', name: 'Tata Consultancy Services', sector: 'IT' },
};

beforeEach(() => {
  jest.resetAllMocks();
  prisma.user.findUnique.mockResolvedValue({ pendingRoundId: null });
  prisma.user.updateMany.mockResolvedValue({ count: 1 });
  prisma.replayRound.findUnique.mockResolvedValue(round);
  prisma.replayRound.findFirst.mockResolvedValue(round);
  prisma.roundCall.findUnique.mockResolvedValue(null);
  prisma.roundCall.create.mockImplementation(async ({ data }) => data);
  prisma.roundCall.groupBy.mockResolvedValue([{ direction: 'UP', _count: { _all: 2 } }, { direction: 'DOWN', _count: { _all: 1 } }]);
  prisma.oosPrediction.findFirst.mockResolvedValue({ sellProb: 0.5, holdProb: 0.3, buyProb: 0.2 });
});

describe('before a call', () => {
  it.each(['/next', `/${ID}`])('GET %s sends only id, horizon and bars', async (path) => {
    const res = await get(path);
    expect(res.status).toBe(200);
    expect(Object.keys(res.body).sort()).toEqual(['bars', 'horizon', 'id']);
    expect(res.body.bars).toHaveLength(90);
    expect(res.text).not.toMatch(/TCS|Tata|"IT"|sector|ticker|name|date|2021|outcome|return|3\.21|stock|crowd|call/i);
  });

  it('refuses a visitor', async () => {
    expect((await request(app).get('/api/rounds/next')).status).toBe(401);
  });
});

describe('GET /next', () => {
  it('serves the pending round again instead of picking another', async () => {
    prisma.user.findUnique.mockResolvedValue({ pendingRoundId: ID });
    expect((await get('/next')).body.id).toBe(ID);
    expect(prisma.user.updateMany).not.toHaveBeenCalled();
  });

  it('gives this tab the round another tab stored first', async () => {
    prisma.user.findUnique.mockResolvedValueOnce({ pendingRoundId: null }).mockResolvedValue({ pendingRoundId: 'other' });
    prisma.user.updateMany.mockResolvedValue({ count: 0 });
    prisma.replayRound.findUnique.mockResolvedValue({ ...round, id: 'other' });
    expect((await get('/next')).body.id).toBe('other');
  });

  it('answers 503 when no round can be made', async () => {
    prisma.replayRound.findFirst.mockResolvedValue(null);
    prisma.stock.findMany.mockResolvedValue([]);
    const res = await get('/next');
    expect(res.status).toBe(503);
    expect(res.body.error).toMatch(/No practice round/);
  });
});

describe('POST /:id/call', () => {
  it('saves the call with the server\'s verdict and reveals the answer', async () => {
    const res = await post(`/${ID}/call`, { direction: 'UP', reason: '   ', correct: false });
    expect(res.status).toBe(200);
    expect(prisma.roundCall.create).toHaveBeenCalledWith({
      data: { roundId: ID, userId: 'u1', direction: 'UP', reason: null, correct: true },
    });
    expect(res.body).toEqual({
      ticker: 'TCS.NS', name: 'Tata Consultancy Services', sector: 'IT', cutDate: '2021-03-15',
      outcomeBars: round.outcomeBars, returnPct: 3.21, outcome: 'UP', direction: 'UP', correct: true,
      crowd: { n: 3, up: 2, flat: 0, down: 1 },
      model: { direction: 'DOWN', correct: false },
    });
  });

  it('has no model without a stored prediction', async () => {
    prisma.oosPrediction.findFirst.mockResolvedValue(null);
    expect((await post(`/${ID}/call`, { direction: 'FLAT' })).body.model).toBeNull();
  });

  it('rejects a reason with a lone surrogate', async () => {
    const res = await post(`/${ID}/call`, { direction: 'UP', reason: 'up \ud800' });
    expect(res.status).toBe(400);
    expect(prisma.roundCall.create).not.toHaveBeenCalled();
  });

  it('answers 401 to a token for a deleted user', async () => {
    prisma.user.findUnique.mockResolvedValue(null);
    expect((await post(`/${ID}/call`, { direction: 'UP' })).status).toBe(401);
    expect(prisma.roundCall.create).not.toHaveBeenCalled();
  });

  it('answers 409 to a second call', async () => {
    prisma.roundCall.create.mockRejectedValue(Object.assign(new Error('unique'), { code: 'P2002' }));
    const res = await post(`/${ID}/call`, { direction: 'UP' });
    expect(res.status).toBe(409);
    expect(res.text).not.toMatch(/TCS|outcome/);
  });

  it.each([
    [{}], [{ direction: 'up' }], [{ direction: 'UP', reason: 'x'.repeat(281) }], [{ direction: 'UP', reason: 5 }],
  ])('rejects %j', async (body) => {
    expect((await post(`/${ID}/call`, body)).status).toBe(400);
    expect(prisma.roundCall.create).not.toHaveBeenCalled();
  });

  it('answers 404 for a malformed or unknown id', async () => {
    expect((await post('/nope/call', { direction: 'UP' })).status).toBe(404);
    expect((await get('/nope')).status).toBe(404);
    prisma.replayRound.findUnique.mockResolvedValue(null);
    expect((await get(`/${ID}`)).status).toBe(404);
  });
});

it('GET /:id after a call returns the round, the reveal and the reason', async () => {
  prisma.roundCall.findUnique.mockResolvedValue({ direction: 'DOWN', reason: 'falling', correct: false });
  const { body } = await get(`/${ID}`);
  expect(body).toMatchObject({ id: ID, horizon: 5, reason: 'falling', reveal: { ticker: 'TCS.NS', direction: 'DOWN', correct: false } });
  expect(body.bars).toHaveLength(90);
});

it('GET /me is the record, not a round', async () => {
  prisma.roundCall.findMany.mockResolvedValue([{ correct: true, round: { outcome: 'UP' } }]);
  expect((await get('/me')).body).toEqual({ n: 1, correct: 1, hitRate: null, baseline: null, low: null, high: null });
});

describe('scoreCalls', () => {
  const calls = (n, right) => Array.from({ length: n }, (_, i) => ({ correct: i < right, outcome: i < n * 0.6 ? 'UP' : 'DOWN' }));

  it('hides the rates below 20 calls', () => {
    expect(scoreCalls(calls(19, 19))).toEqual({ n: 19, correct: 19, hitRate: null, baseline: null, low: null, high: null });
  });

  it('gives the hit rate, the baseline and the 95% Wilson interval', () => {
    const score = scoreCalls(calls(20, 10));
    expect(score).toMatchObject({ n: 20, correct: 10, hitRate: 0.5, baseline: 0.6 });
    expect(score.low).toBeCloseTo(0.2993, 4);
    expect(score.high).toBeCloseTo(0.7007, 4);
  });

  it('keeps the interval inside 0 and 1', () => {
    expect(scoreCalls(calls(20, 0)).low).toBeGreaterThanOrEqual(0);
    expect(scoreCalls(calls(20, 20)).high).toBeLessThanOrEqual(1);
  });
});

describe('creating a round', () => {
  const series = (n, from = Date.UTC(2022, 0, 1)) => Array.from({ length: n }, (_, k) => ({
    date: new Date(from + k * DAY_MS), open: 100, high: 101, low: 99, close: 100, volume: 10,
  }));
  const change = (at, patch) => series(95).map((b, i) => (i === at ? { ...b, ...patch } : b));

  it('skips broken or revealing windows', () => {
    expect(isUsableWindow(series(95))).toBe(true);
    expect(isUsableWindow(change(3, { open: 0 }))).toBe(false);
    expect(isUsableWindow(change(3, { low: null }))).toBe(false);
    expect(isUsableWindow(change(94, { close: 141 }))).toBe(false);
    expect(isUsableWindow(series(95).map((b, i) => (i < 50 ? b : { ...b, date: new Date(+b.date + 15 * DAY_MS) })))).toBe(false);
  });

  it('reads only 95 bars, none after the market date, and reuses the row that won a race', async () => {
    prisma.stock.findMany.mockResolvedValue([{ id: 's1' }]);
    prisma.stockHistory.count.mockResolvedValueOnce(500).mockResolvedValue(300);
    prisma.stockHistory.findMany.mockResolvedValue(series(95));
    prisma.replayRound.create.mockRejectedValue(Object.assign(new Error('unique'), { code: 'P2002' }));

    expect(await createRound('u1')).toBe(round);
    const query = prisma.stockHistory.findMany.mock.calls[0][0];
    expect(query.take).toBe(95);
    expect(query.where.date).toEqual({ lte: marketDate() });
    expect(query.skip).toBeGreaterThanOrEqual(300 - 89);
    expect(query.skip).toBeLessThanOrEqual(500 - 95);
  });

  it('gives up after a bounded number of tries', async () => {
    prisma.stock.findMany.mockResolvedValue([{ id: 's1' }]);
    prisma.stockHistory.count.mockResolvedValue(94);
    expect(await createRound('u1')).toBeNull();
    expect(prisma.stockHistory.count).toHaveBeenCalledTimes(20);
  });
});
