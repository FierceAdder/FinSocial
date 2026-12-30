process.env.JWT_SECRET = 'test_secret_for_ci_only_not_production';

jest.mock('@prisma/client', () => {
  const client = { portfolioHolding: { findMany: jest.fn() } };
  return { PrismaClient: jest.fn(() => client) };
});
jest.mock('bull', () => jest.fn(() => ({ add: jest.fn(), process: jest.fn(), on: jest.fn() })));
jest.mock('../src/utils/logger', () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn() }));

const request = require('supertest');
const jwt = require('jsonwebtoken');
const axios = require('axios');
const { PrismaClient } = require('@prisma/client');
const app = require('../src/app');

const prisma = new PrismaClient();
const token = jwt.sign({ userId: 'u1' }, process.env.JWT_SECRET);
const optimize = () => request(app).post('/api/portfolio/optimize').set('Authorization', `Bearer ${token}`);
const mlFails = (response) => jest.spyOn(axios, 'post').mockRejectedValue(Object.assign(new Error('ml'), { response }));

beforeEach(() => prisma.portfolioHolding.findMany.mockResolvedValue([
  { totalQuantity: 1, averageCost: 1, stock: { ticker: 'A.NS', price: 1 } },
]));
afterEach(() => jest.restoreAllMocks());

it('passes on the reason the service wrote for a refusal', async () => {
  mlFails({ status: 422, data: { error: 'To compare a mix you need shares in at least 2 companies' } });
  const res = await optimize();
  expect(res.status).toBe(422);
  expect(res.body.error).toBe('To compare a mix you need shares in at least 2 companies');
});

it.each([
  [{ status: 401, data: { error: 'Unauthorized' } }],
  [{ status: 502, data: '<html>Bad gateway</html>' }],
  [undefined],
])('answers any other failure with a general message', async (response) => {
  mlFails(response);
  const res = await optimize();
  expect(res.status).toBe(500);
  expect(res.body).toEqual({ error: 'We could not work out a mix right now.' });
});
