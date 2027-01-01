process.env.JWT_SECRET = 'test_secret_for_ci_only_not_production';

jest.mock('@prisma/client', () => {
  const client = { user: { findUnique: jest.fn() } };
  return { PrismaClient: jest.fn(() => client) };
});
jest.mock('bull', () => jest.fn(() => ({ add: jest.fn(), process: jest.fn(), on: jest.fn() })));
jest.mock('../src/utils/logger', () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn() }));

const crypto = require('crypto');
const request = require('supertest');
const jwt = require('jsonwebtoken');
const { PrismaClient } = require('@prisma/client');
const app = require('../src/app');
const { pseudonymForUser } = require('../src/utils/feedAnonymize');

const prisma = new PrismaClient();
const holdings = [{ id: 'h1', totalQuantity: 3, averageCost: 100, stock: { displayTicker: 'TCS' } }];

it('the pseudonym is keyed with the server secret and stable per user', () => {
  const { label } = pseudonymForUser('u1');
  const unsalted = crypto.createHash('sha256').update('u1').digest('hex').toUpperCase();
  expect(label).toMatch(/^Trader #[0-9A-F]{6}$/);
  expect(label).not.toContain(unsalted.slice(0, 4));
  expect(pseudonymForUser('u1').label).toBe(label);
  expect(pseudonymForUser('u2').label).not.toBe(label);

  const secret = process.env.JWT_SECRET;
  process.env.JWT_SECRET = 'another';
  expect(pseudonymForUser('u1').label).not.toBe(label);
  process.env.JWT_SECRET = secret;
});

describe('GET /api/social/users/:userId', () => {
  // Answers like Prisma: holdings come back only if asked for.
  beforeEach(() => prisma.user.findUnique.mockImplementation(async ({ select }) => ({
    id: 'u1', ...(select.holdings && { holdings }),
  })));

  const get = (viewer) => {
    const req = request(app).get('/api/social/users/u1');
    if (viewer) req.set('Authorization', `Bearer ${jwt.sign({ userId: viewer }, process.env.JWT_SECRET)}`);
    return req;
  };

  it.each([['a visitor', null], ['another user', 'u2']])('has no holdings key for %s', async (_, viewer) => {
    const res = await get(viewer);
    expect(res.status).toBe(200);
    expect(res.body).not.toHaveProperty('holdings');
  });

  it('shows the owner their holdings', async () => {
    const res = await get('u1');
    expect(res.body.holdings).toEqual(holdings);
  });
});
