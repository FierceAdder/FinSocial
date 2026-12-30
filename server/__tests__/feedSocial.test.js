process.env.JWT_SECRET = 'test_secret_for_ci_only_not_production';

// A small in-memory database that honours the filters the controllers use.
jest.mock('@prisma/client', () => {
  const db = {};
  const matches = (row, where = {}) => Object.entries(where).every(([key, want]) => {
    if (key === 'OR') return want.some((w) => matches(row, w));
    if (want && typeof want === 'object' && !(want instanceof Date)) {
      if ('in' in want) return want.in.includes(row[key]);
      if ('gt' in want) return row[key] > want.gt;
      if ('lt' in want) return row[key] < want.lt;
      return row[key] >= want.gte;
    }
    return want instanceof Date ? row[key]?.getTime() === want.getTime() : row[key] === want;
  });
  const sorted = (rows, orderBy) => [...rows].sort((a, b) => {
    for (const rule of [orderBy || []].flat()) {
      const [[key, dir]] = Object.entries(rule);
      if (a[key] < b[key]) return dir === 'asc' ? -1 : 1;
      if (a[key] > b[key]) return dir === 'asc' ? 1 : -1;
    }
    return 0;
  });
  let n = 0;
  const table = (name, unique = []) => {
    const rows = () => (db[name] ||= []);
    const insert = (data) => {
      const row = { id: `${name}-${String(++n).padStart(4, '0')}`, createdAt: new Date(), ...data };
      rows().push(row);
      return row;
    };
    return {
      findFirst: jest.fn(async ({ where }) => rows().find((r) => matches(r, where)) || null),
      findUnique: jest.fn(async ({ where }) => rows().find((r) => matches(r, where)) || null),
      findMany: jest.fn(async ({ where, orderBy, skip = 0, take = 1e9 } = {}) => sorted(rows().filter((r) => matches(r, where)), orderBy).slice(skip, skip + take)),
      create: jest.fn(async ({ data }) => insert(data)),
      createMany: jest.fn(async ({ data }) => {
        for (const d of data) if (!rows().some((r) => unique.every((k) => r[k] === d[k]))) insert(d);
      }),
      updateMany: jest.fn(async ({ where, data }) => rows().filter((r) => matches(r, where)).map((r) => Object.assign(r, data))),
      deleteMany: jest.fn(async ({ where }) => {
        const before = rows().length;
        db[name] = rows().filter((r) => !matches(r, where));
        return { count: before - db[name].length };
      }),
      groupBy: jest.fn(async ({ by, where }) => {
        const groups = new Map();
        for (const r of rows().filter((x) => matches(x, where))) {
          const key = by.map((k) => r[k]).join('|');
          const g = groups.get(key) || { ...Object.fromEntries(by.map((k) => [k, r[k]])), _count: { _all: 0, stockId: 0 } };
          g._count._all += 1;
          g._count.stockId += 1;
          groups.set(key, g);
        }
        return [...groups.values()].sort((a, b) => b._count._all - a._count._all);
      }),
    };
  };
  const follows = table('tickerFollow', ['userId', 'stockId']);
  const find = follows.findMany.getMockImplementation();
  follows.findMany.mockImplementation(async (args) => (await find(args))
    .map((f) => ({ ...f, stock: db.stock.find((s) => s.id === f.stockId) })));
  const client = {
    db,
    feedEvent: table('feedEvent'),
    feedReaction: table('feedReaction', ['eventId', 'userId']),
    feedComment: table('feedComment'),
    tickerFollow: follows,
    stock: table('stock'),
    trade: table('trade'),
    notification: table('notification'),
    user: { updateMany: jest.fn(async () => ({ count: 1 })) },
    $transaction: jest.fn(),
  };
  return { PrismaClient: jest.fn(() => client) };
});
jest.mock('bull', () => jest.fn(() => ({ add: jest.fn(async () => {}), process: jest.fn(), on: jest.fn() })));
jest.mock('../src/utils/logger', () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn() }));
jest.mock('../src/services/tradeService', () => ({ applyTrade: jest.fn(), TradeRefused: class extends Error {} }));

const request = require('supertest');
const jwt = require('jsonwebtoken');
const { PrismaClient } = require('@prisma/client');
const app = require('../src/app');
const { applyTrade } = require('../src/services/tradeService');
const { marketDate } = require('../src/utils/marketClock');

const prisma = new PrismaClient();
const { db } = prisma;

// Everything that identifies a person. None of it may leave the server.
const people = ['ann', 'bob'].map((name) => ({
  userId: `uid-${name}-7f3a`, username: `user_${name}`, email: `${name}@private.invalid`, avatarUrl: `https://img.invalid/${name}.png`,
}));
const [ann, bob] = people;
const SECRETS = people.flatMap((p) => Object.values(p));

function expectNoIdentity(value, path = 'response') {
  if (Array.isArray(value)) return value.forEach((v, i) => expectNoIdentity(v, `${path}[${i}]`));
  if (value && typeof value === 'object') {
    for (const [key, v] of Object.entries(value)) {
      expect(`${path}.${key}`).not.toMatch(/\.(user|userId|user_id|username|email|avatar|avatarUrl)$/i);
      expectNoIdentity(v, `${path}.${key}`);
    }
  } else if (typeof value === 'string') {
    for (const secret of SECRETS) expect(`${path}: ${value}`).not.toContain(secret);
  }
  return undefined;
}

/** Every answer in this file goes through the privacy walk. */
async function call(method, url, person, body) {
  const req = request(app)[method](`/api/feed${url}`);
  if (person) req.set('Authorization', `Bearer ${jwt.sign({ userId: person.userId }, process.env.JWT_SECRET)}`);
  const res = await (body === undefined ? req : req.send(body));
  expectNoIdentity(res.body);
  return res;
}

const event = (id, extra) => ({
  id, userId: ann.userId, user: ann, type: 'trade', isPublic: true, ticker: 'TCS',
  createdAt: new Date('2026-12-30T10:00:00Z'), payload: { side: 'BUY', quantity: 7, ticker: 'TCS' }, ...extra,
});

beforeEach(() => {
  for (const key of Object.keys(db)) delete db[key];
  db.stock = [{ id: 's1', ticker: 'TCS.NS', displayTicker: 'TCS', name: 'Tata', price: 100, lastUpdated: marketDate() }];
  db.feedEvent = [event('e1'), event('hidden', { isPublic: false }), event('e2', { userId: bob.userId, ticker: 'INFY', createdAt: new Date('2026-12-30T09:00:00Z') })];
});

describe('reactions', () => {
  it('sets, changes and removes one per person, and the feed counts them', async () => {
    await call('put', '/e1/reaction', bob, { type: 'agree' });
    await call('put', '/e1/reaction', ann, { type: 'agree' });
    const changed = await call('put', '/e1/reaction', bob, { type: 'curious' });
    expect(changed.body).toEqual({ reactions: { agree: 1, curious: 1, cautious: 0 }, myReaction: 'curious' });

    const feed = await call('get', '', ann);
    expect(feed.body[0]).toMatchObject({ id: 'e1', reactions: { agree: 1, curious: 1, cautious: 0 }, myReaction: 'agree', actor: { label: 'You' }, isOwn: true });
    expect((await call('get', '')).body[0].myReaction).toBeNull();

    for (let i = 0; i < 2; i += 1) {
      const gone = await call('delete', '/e1/reaction', bob);
      expect(gone.body).toEqual({ reactions: { agree: 1, curious: 0, cautious: 0 }, myReaction: null });
    }
  });

  it('gives no 500 and keeps one row when two PUTs arrive together', async () => {
    const [a, b] = await Promise.all(['agree', 'cautious'].map((type) => call('put', '/e1/reaction', bob, { type })));
    expect([a.status, b.status]).toEqual([200, 200]);
    expect(db.feedReaction).toHaveLength(1);
    expect(prisma.feedReaction.createMany).toHaveBeenCalledWith(expect.objectContaining({ skipDuplicates: true }));
  });

  it('refuses an unknown type and a signed-out writer', async () => {
    expect((await call('put', '/e1/reaction', bob, { type: 'love' })).status).toBe(400);
    expect((await call('put', '/e1/reaction', bob)).status).toBe(400);
    expect((await call('put', '/e1/reaction', null, { type: 'agree' })).status).toBe(401);
    expect((await call('delete', '/e1/reaction', null)).status).toBe(401);
  });
});

it.each(['hidden', 'nothing', '%00'])('answers 404 for the event "%s"', async (id) => {
  expect((await call('put', `/${id}/reaction`, bob, { type: 'agree' })).status).toBe(404);
  expect((await call('delete', `/${id}/reaction`, bob)).status).toBe(404);
  expect((await call('get', `/${id}/comments`)).status).toBe(404);
  expect((await call('post', `/${id}/comments`, bob, { body: 'hi' })).status).toBe(404);
});

describe('comments', () => {
  it('shows commenters by the same pseudonym as traders, and the viewer as You', async () => {
    const posted = await call('post', '/e1/comments', bob, { body: '  Why now?  ' });
    expect(posted.status).toBe(201);
    expect(posted.body).toMatchObject({ body: 'Why now?', actor: { label: 'You' }, isOwn: true });

    const asAnn = await call('get', '/e1/comments', ann);
    const feed = await call('get', '');
    const bobAsTrader = feed.body.find((e) => e.id === 'e2').actor.label;
    expect(bobAsTrader).toMatch(/^Trader #[0-9A-F]{6}$/);
    expect(asAnn.body.comments).toEqual([expect.objectContaining({ actor: { label: bobAsTrader, initials: 'T' }, isOwn: false })]);
    expect((await call('get', '/e1/comments')).status).toBe(200);
    expect(feed.body.find((e) => e.id === 'e1').commentCount).toBe(1);
  });

  it.each([[''], ['   '], ['x'.repeat(501)], ['a\0b'], ['a\ud800b'], [5], [undefined]])('refuses the body %#', async (body) => {
    expect((await call('post', '/e1/comments', bob, { body })).status).toBe(400);
    expect(db.feedComment || []).toHaveLength(0);
  });

  it('takes 500 characters, needs sign-in, and pages oldest first', async () => {
    expect((await call('post', '/e1/comments', bob, { body: 'x'.repeat(500) })).status).toBe(201);
    expect((await call('post', '/e1/comments', null, { body: 'hi' })).status).toBe(401);
    const at = new Date('2026-12-30T11:00:00Z');
    db.feedComment = Array.from({ length: 25 }, (_, i) => ({
      id: `c${String(i).padStart(2, '0')}`, eventId: 'e1', userId: ann.userId, body: `${i}`, createdAt: at,
    }));
    const first = await call('get', '/e1/comments');
    expect(first.body.comments.map((c) => c.body)).toEqual(Array.from({ length: 20 }, (_, i) => `${i}`));
    const rest = await call('get', `/e1/comments?after=${encodeURIComponent(first.body.next)}`);
    expect(rest.body.comments.map((c) => c.body)).toEqual(['20', '21', '22', '23', '24']);
    expect(rest.body.next).toBeNull();
    for (const after of ['nonsense', 'x_y', '%00']) {
      expect((await call('get', `/e1/comments?after=${after}`)).status).toBe(400);
    }
  });

  it('lets only the author delete; anyone else gets 404', async () => {
    const { body: { id } } = await call('post', '/e1/comments', bob, { body: 'mine' });
    expect((await call('delete', `/comments/${id}`, ann)).status).toBe(404);
    expect((await call('delete', `/comments/${id}`)).status).toBe(401);
    expect(db.feedComment).toHaveLength(1);
    expect((await call('delete', `/comments/${id}`, bob)).status).toBe(200);
    expect((await call('delete', `/comments/${id}`, bob)).status).toBe(404);
  });

  it('limits how fast one person can post', async () => {
    const spammer = { userId: 'uid-spam' };
    for (let i = 0; i < 30; i += 1) await call('post', '/e1/comments', spammer, { body: 'hi' });
    expect((await call('post', '/e1/comments', spammer, { body: 'hi' })).status).toBe(429);
  });
});

describe('following a stock', () => {
  it('is idempotent both ways and 404s an unknown ticker', async () => {
    for (let i = 0; i < 2; i += 1) expect((await call('put', '/follow/TCS', bob)).body).toEqual({ ticker: 'TCS', following: true });
    expect(db.tickerFollow).toHaveLength(1);
    for (let i = 0; i < 2; i += 1) expect((await call('delete', '/follow/TCS', bob)).body).toEqual({ ticker: 'TCS', following: false });
    expect(db.tickerFollow).toHaveLength(0);
    expect((await call('put', '/follow/NOPE', bob)).status).toBe(404);
    expect((await call('delete', '/follow/NOPE', bob)).status).toBe(404);
    expect((await call('put', '/follow/TCS', null)).status).toBe(401);
  });

  it('filters the following feed to followed stocks, empty before any follow', async () => {
    expect((await call('get', '?following=1', bob)).body).toEqual([]);
    await call('put', '/follow/TCS', bob);
    const res = await call('get', '?following=1', bob);
    expect(res.body.map((e) => [e.id, e.following])).toEqual([['e1', true]]);
    expect((await call('get', '?following=1')).status).toBe(401);
    expect((await call('get', '', bob)).body.map((e) => e.following)).toEqual([true, false]);
  });

  it.each(['0', '-1', 'two', '1.5', '99999', '1&page=2'])('refuses page=%s', async (page) => {
    expect((await call('get', `?page=${page}`)).status).toBe(400);
  });

  it('uses the same number of queries for one post as for many', async () => {
    db.feedEvent = Array.from({ length: 20 }, (_, i) => event(`m${i}`));
    jest.clearAllMocks();
    await call('get', '', bob);
    const count = ['feedEvent', 'feedReaction', 'feedComment', 'tickerFollow']
      .flatMap((t) => Object.values(prisma[t])).reduce((sum, fn) => sum + fn.mock.calls.length, 0);
    expect(count).toBe(5);
    jest.clearAllMocks();
    await call('get', '?following=1', bob);
    expect(prisma.tickerFollow.findMany).toHaveBeenCalledTimes(1);
  });

  it('lists only the viewer\'s own followed tickers', async () => {
    await call('put', '/follow/TCS', bob);
    expect((await call('get', '/follow', bob)).body).toEqual(['TCS']);
    expect((await call('get', '/follow', ann)).body).toEqual([]);
    expect((await call('get', '/follow')).status).toBe(401);
  });

  it('pages back from a cursor, so newer posts do not repeat or hide older ones', async () => {
    const at = new Date('2026-12-30T10:00:00.000Z');
    db.feedEvent = Array.from({ length: 25 }, (_, i) => event(`p${String(i).padStart(2, '0')}`, { createdAt: at }));
    const first = (await call('get', '')).body;
    db.feedEvent.push(event('newer', { createdAt: new Date(at.getTime() + 1000) }));
    const last = first.at(-1);
    const older = (await call('get', `?before=${encodeURIComponent(`${last.createdAt}_${last.id}`)}`)).body;
    expect([...first, ...older].map((e) => e.id)).toEqual(Array.from({ length: 25 }, (_, i) => `p${String(24 - i).padStart(2, '0')}`));
  });

  it.each(['x', '2026_a', '%2B275760-01-01T00:00:00.000Z_a', '9999-12-31T00:00:00.000Z_a', '2026-13-45T00:00:00.000Z_a'])('refuses the cursor %s', async (cursor) => {
    expect((await call('get', `?before=${cursor}`)).status).toBe(400);
    expect((await call('get', `/e1/comments?after=${cursor}`)).status).toBe(400);
  });
});

describe('trending', () => {
  it('counts trades by their real time over 7 days, and is empty with no trades', async () => {
    expect((await call('get', '/trending')).body).toEqual([]);
    const days = (n) => new Date(Date.now() - n * 24 * 60 * 60 * 1000);
    db.trade = [days(1), days(6), days(8)].map((timestamp) => ({ stockId: 's1', userId: ann.userId, timestamp }));
    expect((await call('get', '/trending')).body).toEqual([{ ticker: 'TCS.NS', displayTicker: 'TCS', trades: 2 }]);
  });
});

describe('a new trade', () => {
  afterEach(() => { delete global.io; });

  it('stores the ticker and tells everyone else a pseudonym; the old copy route is gone', async () => {
    const sent = [];
    const to = (audience) => ({ emit: (name, data) => sent.push({ audience, name, data }) });
    global.io = { to: (room) => to(`only ${room}`), except: (room) => to(`all but ${room}`) };
    applyTrade.mockResolvedValue({ trade: { id: 't1' }, newBalance: 1 });
    prisma.$transaction.mockImplementation((fn) => fn({}));
    const auth = `Bearer ${jwt.sign({ userId: ann.userId }, process.env.JWT_SECRET)}`;

    const res = await request(app).post('/api/trades/execute').set('Authorization', auth)
      .send({ stockId: 's1', side: 'BUY', quantity: 1, parentTradeId: 'someone-elses' });
    expect(res.status).toBe(200);
    expect(applyTrade.mock.calls[0][1]).not.toHaveProperty('parentTradeId');
    expect(db.feedEvent.at(-1)).toMatchObject({ ticker: 'TCS', payload: { ticker: 'TCS' } });

    expect(sent.map((s) => [s.audience, s.name, s.data.actor.label === 'You'])).toEqual([
      [`only user:${ann.userId}`, 'feed:new', true],
      [`all but user:${ann.userId}`, 'feed:new', false],
    ]);
    sent.forEach((s) => expectNoIdentity(s.data, 'event'));
    expect((await request(app).post('/api/trades/copy/t1').set('Authorization', auth)).status).toBe(404);
  });
});
