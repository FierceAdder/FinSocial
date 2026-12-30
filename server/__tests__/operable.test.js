process.env.JWT_SECRET = 'test_secret_for_ci_only_not_production';
process.env.DATABASE_URL = 'postgresql://test:test@localhost:5432/testdb';
process.env.NODE_ENV = 'test';

const request = require('supertest');
const jwt = require('jsonwebtoken');
const { spawnSync } = require('child_process');
const path = require('path');

const mockUpdateMany = jest.fn();
jest.mock('@prisma/client', () => ({
  PrismaClient: jest.fn(() => ({ user: { updateMany: (...a) => mockUpdateMany(...a) } })),
}));
jest.mock('bull', () => jest.fn(() => ({ add: jest.fn(), process: jest.fn(), on: jest.fn() })));

const app = require('../src/app');
const { requireAuth, optionalAuth } = require('../src/middleware/auth');

const call = (mw, userId) => {
  const req = { headers: { authorization: `Bearer ${jwt.sign({ userId }, process.env.JWT_SECRET)}` } };
  const next = jest.fn();
  mw(req, {}, next);
  return next;
};
const flush = () => new Promise((r) => setImmediate(r));

describe('lastSeenAt', () => {
  afterEach(() => { mockUpdateMany.mockReset(); jest.restoreAllMocks(); });

  it('writes once per user per hour, conditionally', async () => {
    const t = Date.now();
    const clock = jest.spyOn(Date, 'now').mockReturnValue(t);
    mockUpdateMany.mockResolvedValue({ count: 1 });
    call(requireAuth, 'a'); call(requireAuth, 'a'); call(optionalAuth, 'a');
    await flush();
    expect(mockUpdateMany).toHaveBeenCalledTimes(1);
    expect(mockUpdateMany.mock.calls[0][0].where).toEqual({
      id: 'a', OR: [{ lastSeenAt: null }, { lastSeenAt: { lt: new Date(t - 3600000) } }],
    });
    clock.mockReturnValue(t + 3600000);
    call(requireAuth, 'a');
    await flush();
    expect(mockUpdateMany).toHaveBeenCalledTimes(2);
  });

  it('never delays or fails the request', async () => {
    mockUpdateMany.mockReturnValueOnce(new Promise(() => {})).mockRejectedValueOnce(new Error('db down'));
    expect(call(requireAuth, 'slow')).toHaveBeenCalled();
    expect(call(requireAuth, 'broken')).toHaveBeenCalled();
    await flush();
  });
});

describe('/metrics', () => {
  afterEach(() => { delete process.env.METRICS_TOKEN; });

  it('is 404 without a configured token', async () => {
    expect((await request(app).get('/metrics')).status).toBe(404);
    expect((await request(app).get('/metrics').set('Authorization', 'Bearer undefined')).status).toBe(404);
  });

  it('needs the matching bearer token', async () => {
    process.env.METRICS_TOKEN = 's3cret';
    for (const url of ['/metrics', '/metrics/', '/METRICS']) {
      expect((await request(app).get(url)).status).toBe(404);
    }
    expect((await request(app).get('/metrics').set('Authorization', 'Bearer wrong!')).status).toBe(404);
    const ok = await request(app).get('/metrics').set('Authorization', 'Bearer s3cret');
    expect(ok.status).toBe(200);
    expect(ok.text).toContain('http_request_duration_seconds');
  });
});

describe('seed', () => {
  it('refuses to run in production', () => {
    const run = spawnSync(process.execPath, [path.join(__dirname, '../prisma/seed.js')], {
      env: { ...process.env, NODE_ENV: 'production' }, encoding: 'utf8',
    });
    expect(run.status).toBe(1);
    expect(run.stderr).toContain('Refusing to seed');
  });
});

describe('boot migration', () => {
  const { prepareStep } = require('../prisma/migrate');
  const app = ['User', 'Stock'];

  it('records the baseline only for a database that has the app tables and no history', () => {
    expect(prepareStep(['User', 'Stock', 'langchain_pg_embedding'], app)).toBe('record');
    expect(prepareStep(['User', 'Stock', '_prisma_migrations'], app)).toBeNull();
    expect(prepareStep([], app)).toBeNull();
    expect(prepareStep(['langchain_pg_embedding'], app)).toBe('create');
    expect(() => prepareStep(['User'], app)).toThrow('missing: Stock');
  });
});
