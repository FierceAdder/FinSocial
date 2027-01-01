process.env.JWT_SECRET = 'test_secret_for_ci_only_not_production';

jest.mock('@prisma/client', () => {
  const client = {
    user: { findUnique: jest.fn(), create: jest.fn() },
    $queryRaw: jest.fn(),
  };
  return { PrismaClient: jest.fn(() => client) };
});
jest.mock('bull', () => jest.fn(() => ({ add: jest.fn(), process: jest.fn(), on: jest.fn() })));
jest.mock('../src/utils/logger', () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn() }));

const request = require('supertest');
const bcrypt = require('bcrypt');
const jwt = require('jsonwebtoken');
const { PrismaClient } = require('@prisma/client');
const app = require('../src/app');

const prisma = new PrismaClient();
const FIELDS = ['id', 'email', 'username', 'firstName', 'lastName', 'experienceLevel',
  'virtualBalance', 'isVerified', 'bio', 'avatarUrl', 'createdAt'];
const row = {
  id: 'u1', email: 'Asha.K@Example.com', username: 'asha_abc123', firstName: 'Asha', lastName: 'K',
  experienceLevel: 'beginner', virtualBalance: 1000000, isVerified: true, bio: null, avatarUrl: null,
  createdAt: '2026-01-01T00:00:00.000Z',
};
const body = { email: 'rk.secret99@example.com', password: 'longenough', firstName: 'Asha', lastName: 'K' };

// The auth limiter is per IP, so each request gets its own.
let ip = 0;
const post = (path) => request(app).post(`/api/auth/${path}`).set('X-Forwarded-For', `10.0.0.${(ip += 1)}`);
const clash = (field) => Object.assign(new Error('Unique constraint failed'), { code: 'P2002', meta: { target: [field] } });
const echoCreate = async ({ data, select }) => {
  const all = { ...row, ...data };
  return Object.fromEntries(Object.keys(select).map((k) => [k, all[k]]));
};

beforeEach(() => {
  jest.resetAllMocks();
  prisma.$queryRaw.mockResolvedValue([]);
  prisma.user.create.mockImplementation(echoCreate);
});

it('a short password is 400 on the password field', async () => {
  const res = await post('register').send({ ...body, password: 'abc' });
  expect(res.status).toBe(400);
  expect(res.body).toEqual({ error: 'Password must be at least 8 characters', field: 'password' });
});

it('a bad login is 400 on the field', async () => {
  const res = await post('login').send({ email: 'nope', password: 'x' });
  expect(res.status).toBe(400);
  expect(res.body.field).toBe('email');
});

it.each(['register', 'login'])('%s without a body is 400', async (path) => {
  const res = await post(path);
  expect(res.status).toBe(400);
  expect(res.body).toEqual({ error: 'Email is required', field: 'email' });
});

it('builds the username from the first name, never the email', async () => {
  const res = await post('register').send(body);
  expect(res.status).toBe(201);
  expect(res.body.user.username).toMatch(/^asha_[a-z0-9]{6}$/);
  expect(res.body.user.username).not.toMatch(/rk|secret/);
});

it('falls back to trader when the name has no letters or digits', async () => {
  const res = await post('register').send({ ...body, firstName: 'आशा' });
  expect(res.body.user.username).toMatch(/^trader_[a-z0-9]{6}$/);
});

it('stores the email trimmed and lowercased', async () => {
  await post('register').send({ ...body, email: '  New.User@Example.COM ' });
  expect(prisma.user.create.mock.calls[0][0].data.email).toBe('new.user@example.com');
});

it('refuses an email that exists in any case', async () => {
  prisma.$queryRaw.mockResolvedValue([{ id: 'u1' }]);
  const res = await post('register').send({ ...body, email: 'ASHA.K@example.com' });
  expect(res.status).toBe(400);
  expect(res.body).toEqual({ error: 'Email already exists', field: 'email' });
  expect(prisma.$queryRaw.mock.calls[0]).toContain('asha.k@example.com');
});

it('a lost race on email is the same 400', async () => {
  prisma.user.create.mockRejectedValue(clash('email'));
  const res = await post('register').send(body);
  expect(res.status).toBe(400);
  expect(res.body).toEqual({ error: 'Email already exists', field: 'email' });
});

it('a username clash is retried with a new one', async () => {
  prisma.user.create.mockRejectedValueOnce(clash('username'));
  const res = await post('register').send(body);
  expect(res.status).toBe(201);
  const [first, second] = prisma.user.create.mock.calls.map((c) => c[0].data.username);
  expect(second).not.toBe(first);
});

it('an account stored with capitals can log in, and login never leaks the hash', async () => {
  prisma.$queryRaw.mockResolvedValue([{ id: 'u1' }]);
  prisma.user.findUnique.mockResolvedValue({ ...row, passwordHash: await bcrypt.hash('longenough', 4) });
  const res = await post('login').send({ email: ' asha.k@example.com ', password: 'longenough' });
  expect(res.status).toBe(200);
  expect(Object.keys(res.body.user).sort()).toEqual([...FIELDS].sort());
  expect(res.body.user.isVerified).toBe(true);
});

it('register and getMe return the same fields as login', async () => {
  const registered = await post('register').send(body);
  expect(Object.keys(registered.body.user).sort()).toEqual([...FIELDS].sort());

  prisma.user.findUnique.mockResolvedValue(row);
  const token = jwt.sign({ userId: 'u1' }, process.env.JWT_SECRET);
  await request(app).get('/api/auth/me').set('Authorization', `Bearer ${token}`).expect(200);
  expect(Object.keys(prisma.user.findUnique.mock.calls[0][0].select).sort()).toEqual([...FIELDS].sort());
});
