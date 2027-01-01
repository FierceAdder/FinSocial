process.env.JWT_SECRET = 'test_secret_for_ci_only_not_production';

jest.mock('@prisma/client', () => {
  const client = {
    stock: { findUnique: jest.fn(), findMany: jest.fn(), create: jest.fn() },
    stockHistory: { findFirst: jest.fn(), findMany: jest.fn() },
    forumQuestion: { findUnique: jest.fn() },
    user: { findUnique: jest.fn() },
    portfolioHolding: { findMany: jest.fn() },
    $queryRaw: jest.fn(),
    newsArticle: { findMany: jest.fn() },
  };
  return { PrismaClient: jest.fn(() => client) };
});
jest.mock('bull', () => jest.fn(() => ({ add: jest.fn(), process: jest.fn(), on: jest.fn() })));
jest.mock('../src/utils/logger', () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn() }));

const request = require('supertest');
const jwt = require('jsonwebtoken');
const axios = require('axios');
const { PrismaClient } = require('@prisma/client');
const app = require('../src/app');
const { marketDayEnd } = require('../src/utils/marketClock');
const DAY = 86400000;
const { internalPost } = require('../src/utils/serviceUrls');

const prisma = new PrismaClient();
const bearer = (userId) => `Bearer ${jwt.sign({ userId }, process.env.JWT_SECRET)}`;

afterEach(() => jest.restoreAllMocks());

it('an unknown ticker is 404 and never creates a stock', async () => {
  prisma.stock.findUnique.mockResolvedValue(null);
  const res = await request(app).get('/api/stocks/AAPL');
  expect(res.status).toBe(404);
  expect(prisma.stock.create).not.toHaveBeenCalled();
});

it('the stock list carries each share\'s own recent closes, and an empty list for one with no history', async () => {
  prisma.stock.findMany.mockResolvedValue([{ id: 'a', signals: [] }, { id: 'b', signals: [] }]);
  prisma.stockHistory.findFirst.mockResolvedValue({ date: new Date('2026-11-27') });
  prisma.stockHistory.findMany.mockResolvedValue([{ stockId: 'a', close: 1 }, { stockId: 'a', close: 2 }]);
  const res = await request(app).get('/api/stocks');
  expect(res.body.map((s) => s.spark)).toEqual([[1, 2], []]);
  expect(prisma.stockHistory.findMany.mock.calls[0][0].where.date.gte).toEqual(new Date('2026-10-13'));
});

it('GET /api/market needs no sign-in', async () => {
  const res = await request(app).get('/api/market');
  expect(res.body).toEqual({ date: expect.stringMatching(/^\d{4}-\d\d-\d\d$/), lagDays: 31 });
});

it('news covers only the week up to the market date, and drops the stock AI sentence', async () => {
  prisma.newsArticle.findMany.mockResolvedValue([
    { title: 'a', summary: 'a. Market participants are monitoring this development for potential impact.' },
  ]);
  const res = await request(app).get('/api/feed/news');
  expect(prisma.newsArticle.findMany.mock.calls[0][0].where).toEqual({
    publishedAt: { gte: new Date(marketDayEnd().getTime() - 7 * DAY), lte: marketDayEnd() },
  });
  expect(res.body[0].summary).toBeNull();
});

it('a holding with no price counts at cost and shows no price or profit', async () => {
  prisma.user.findUnique.mockResolvedValue({ virtualBalance: 10 });
  prisma.portfolioHolding.findMany.mockResolvedValue([
    { id: 'h1', stockId: 's1', totalQuantity: 2, averageCost: 100, stock: { ticker: 'X.NS', price: 0 } },
    { id: 'h2', stockId: 's2', totalQuantity: 1, averageCost: 50, stock: { ticker: 'Y.NS', price: 60 } },
  ]);
  const res = await request(app).get('/api/portfolio').set('Authorization', bearer('u1'));
  expect(res.body.holdings[0]).toMatchObject({ ltp: null, pnl: null, pnlPct: null, currentValue: 200 });
  expect(res.body).toMatchObject({ totalValue: 260, totalPnl: 10, totalInvested: 250 });
});

it.each(['signals', 'news'])('POST /api/feed/%s/refresh no longer exists', async (kind) => {
  const res = await request(app).post(`/api/feed/${kind}/refresh`);
  expect(res.status).toBe(404);
});

it('FinBot and forum AI share 20 requests per hour per user', async () => {
  prisma.forumQuestion.findUnique.mockResolvedValue(null);
  const finbot = (user) => request(app).post('/api/tribe/finbot').set('Authorization', bearer(user)).send({});
  const suggest = (user) => request(app).post('/api/forum/q1/ai-suggest').set('Authorization', bearer(user));

  for (let i = 0; i < 10; i += 1) {
    expect((await finbot('u1')).status).toBe(400);
    expect((await suggest('u1')).status).toBe(404);
  }
  const refused = await finbot('u1');
  expect(refused.status).toBe(429);
  expect(refused.body.error).toMatch(/try again later/);
  expect((await suggest('u1')).status).toBe(429);
  expect((await finbot('u2')).status).toBe(400); // same IP, different user
});

it('a long forum question is cut to fit the AI service cap, title and tags included', async () => {
  prisma.forumQuestion.findUnique.mockResolvedValue({
    title: 't'.repeat(500), body: 'b'.repeat(5000), tags: Array(30).fill('g'.repeat(100)),
  });
  const post = jest.spyOn(axios, 'post').mockResolvedValue({ data: { suggestion: 'ok' } });
  const res = await request(app).post('/api/forum/q1/ai-suggest').set('Authorization', bearer('u3'));
  expect(res.status).toBe(200);
  const { questionTitle, questionBody, tags } = post.mock.calls[0][1];
  expect(questionTitle.length + questionBody.length + tags.join('').length).toBe(2000);
  expect(tags).toHaveLength(10);
});

it('internalPost sends the key only when it is set', async () => {
  const post = jest.spyOn(axios, 'post').mockResolvedValue({});
  const before = process.env.INTERNAL_SERVICE_KEY;

  process.env.INTERNAL_SERVICE_KEY = 'k1';
  await internalPost('http://ml/predict', {}, { timeout: 5 });
  expect(post.mock.calls[0][2]).toEqual({ timeout: 5, headers: { 'X-Internal-Key': 'k1' } });

  delete process.env.INTERNAL_SERVICE_KEY;
  await internalPost('http://ml/predict', {}, { timeout: 5 });
  expect(post.mock.calls[1][2]).toEqual({ timeout: 5 });

  if (before !== undefined) process.env.INTERNAL_SERVICE_KEY = before;
});
