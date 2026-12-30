process.env.JWT_SECRET = 'test_secret_for_ci_only_not_production';

jest.mock('@prisma/client', () => {
  const client = {
    stock: { findUnique: jest.fn(), create: jest.fn() },
    forumQuestion: { findUnique: jest.fn() },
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

it('GET /api/market needs no sign-in', async () => {
  const res = await request(app).get('/api/market');
  expect(res.body).toEqual({ date: expect.stringMatching(/^\d{4}-\d\d-\d\d$/), lagDays: 31 });
});

it('news stops at the market date and drops the stock AI sentence', async () => {
  prisma.newsArticle.findMany.mockResolvedValue([
    { title: 'a', summary: 'a. Market participants are monitoring this development for potential impact.' },
  ]);
  const res = await request(app).get('/api/feed/news');
  expect(prisma.newsArticle.findMany.mock.calls[0][0].where).toEqual({ publishedAt: { lte: marketDayEnd() } });
  expect(res.body[0].summary).toBeNull();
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
