process.env.JWT_SECRET = 'test_secret_for_ci_only_not_production';

jest.mock('@prisma/client', () => {
  const table = () => ({ findFirst: jest.fn() });
  const client = {
    user: { findUnique: jest.fn(), updateMany: jest.fn() },
    roundCall: table(),
    forumQuestion: table(),
    chatMessage: table(),
    trade: table(),
  };
  return { PrismaClient: jest.fn(() => client) };
});
jest.mock('bull', () => jest.fn(() => ({ add: jest.fn(), process: jest.fn(), on: jest.fn() })));
jest.mock('../src/utils/logger', () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn() }));

const request = require('supertest');
const jwt = require('jsonwebtoken');
const { PrismaClient } = require('@prisma/client');
const app = require('../src/app');

const prisma = new PrismaClient();
const auth = { Authorization: `Bearer ${jwt.sign({ userId: 'u1' }, process.env.JWT_SECRET)}` };
const get = () => request(app).get('/api/auth/first-steps').set(auth);
const dismiss = () => request(app).post('/api/auth/first-steps/dismiss').set(auth);
const row = { id: 'x' };

beforeEach(() => {
  jest.resetAllMocks();
  prisma.user.findUnique.mockResolvedValue({ firstStepsDismissedAt: null });
  prisma.user.updateMany.mockResolvedValue({ count: 1 });
});

it('both routes need a sign-in', async () => {
  expect((await request(app).get('/api/auth/first-steps')).status).toBe(401);
  expect((await request(app).post('/api/auth/first-steps/dismiss')).status).toBe(401);
});

it('a new user has done nothing', async () => {
  const res = await get();
  expect(res.body).toEqual({ playedRound: false, askedQuestion: false, placedTrade: false, dismissed: false });
});

it.each([
  ['roundCall', 'playedRound'],
  ['forumQuestion', 'askedQuestion'],
  ['chatMessage', 'askedQuestion'],
  ['trade', 'placedTrade'],
])('a %s row of this user marks %s, whenever it was made', async (table, step) => {
  prisma[table].findFirst.mockResolvedValue(row);
  const res = await get();
  expect(res.body[step]).toBe(true);
  expect(Object.values(res.body).filter(Boolean)).toHaveLength(1);
  const { where } = prisma[table].findFirst.mock.calls[0][0];
  expect(where.userId).toBe('u1');
  expect(where).not.toHaveProperty('createdAt');
});

it('only a Lounge message a person wrote counts', async () => {
  await get();
  expect(prisma.chatMessage.findFirst.mock.calls[0][0].where)
    .toEqual({ userId: 'u1', isBot: false, channel: { slug: 'beginners-lounge' } });
});

it('dismiss writes only an empty date, so asking twice changes nothing', async () => {
  expect((await dismiss()).body).toEqual({ dismissed: true });
  prisma.user.updateMany.mockResolvedValue({ count: 0 });
  const again = await dismiss();
  expect(again.status).toBe(200);
  expect(again.body).toEqual({ dismissed: true });
  expect(prisma.user.updateMany.mock.calls[1][0].where).toEqual({ id: 'u1', firstStepsDismissedAt: null });
});

it('reports a dismissal', async () => {
  prisma.user.findUnique.mockResolvedValue({ firstStepsDismissedAt: new Date() });
  expect((await get()).body.dismissed).toBe(true);
});

it('a database failure is a 500, not a set of false steps', async () => {
  prisma.trade.findFirst.mockRejectedValue(new Error('down'));
  const res = await get();
  expect(res.status).toBe(500);
  expect(res.body).not.toHaveProperty('placedTrade');
});
