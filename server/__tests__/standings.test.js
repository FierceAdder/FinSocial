jest.mock('@prisma/client', () => {
  const client = {
    $transaction: jest.fn(),
    $executeRaw: jest.fn(),
    $queryRaw: jest.fn(),
    user: { updateMany: jest.fn(), update: jest.fn(), findUnique: jest.fn() },
    leaderboardSnapshot: { deleteMany: jest.fn(), createMany: jest.fn() },
    roundCall: { findMany: jest.fn() },
  };
  return { PrismaClient: jest.fn(() => client) };
});
jest.mock('bull', () => jest.fn(() => ({ add: jest.fn(), process: jest.fn(), on: jest.fn() })));
jest.mock('../src/utils/logger', () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn() }));

const request = require('supertest');
const { PrismaClient } = require('@prisma/client');
const app = require('../src/app');
const { rankPlayers, isMentor, recordFor, updateStandings } = require('../src/services/standings');
const { scoreCalls } = require('../src/services/roundService');

const prisma = new PrismaClient();
const NOW = new Date('2026-12-30T12:00:00Z');
const ago = (days) => new Date(NOW - days * 24 * 60 * 60 * 1000);

/** `right` of `total` correct, over an even mix of outcomes. */
const calls = (userId, total, right, days = 0) => Array.from({ length: total }, (_, i) => (
  { userId, correct: i < right, outcome: ['UP', 'FLAT', 'DOWN'][i % 3], at: ago(days) }
));

let stored;
beforeEach(() => {
  jest.clearAllMocks();
  stored = [];
  prisma.$transaction.mockImplementation((fn) => fn(prisma));
  // Stands in for the grouped SQL: filters by the date it is given, then counts.
  prisma.$queryRaw.mockImplementation(async (_sql, since) => {
    const groups = new Map();
    for (const c of stored.filter((x) => x.at >= new Date(since))) {
      const key = `${c.userId}|${c.outcome}|${c.correct}`;
      const g = groups.get(key) || { userId: c.userId, outcome: c.outcome, correct: c.correct, n: 0 };
      g.n += 1;
      groups.set(key, g);
    }
    return [...groups.values()];
  });
});

// The job writes the periods in this order.
const board = (period) => prisma.leaderboardSnapshot.createMany.mock.calls[['weekly', 'monthly', 'alltime'].indexOf(period)][0].data;

it.each([
  [{ n: 99, low: 0.9, baseline: 0.4 }, false],
  [{ n: 100, low: 0.41, baseline: 0.4 }, true],
  [{ n: 100, low: 0.4, baseline: 0.4 }, false],
])('isMentor(%j) is %s', (score, expected) => expect(isMentor(score)).toBe(expected));

it('does not rank 3 correct of 3', () => {
  expect(rankPlayers([{ userId: 'a', ...scoreCalls(calls('a', 3, 3)) }])).toEqual([]);
});

it('ranks by the low bound, then by number of calls', () => {
  const rows = [
    { userId: 'few', n: 20, low: 0.4 },
    { userId: 'best', n: 20, low: 0.5 },
    { userId: 'many', n: 80, low: 0.4 },
  ];
  expect(rankPlayers(rows).map((r) => r.userId)).toEqual(['best', 'many', 'few']);
});

it('scores each period from its own calls only', async () => {
  stored = [...calls('a', 25, 20, 1), ...calls('a', 30, 0, 10), ...calls('a', 40, 0, 60), ...calls('b', 19, 19, 1)];
  await updateStandings(NOW);
  expect(board('weekly')).toEqual([expect.objectContaining({ userId: 'a', rank: 1, calls: 25, correct: 20, hitRate: 0.8 })]);
  expect(board('monthly')[0]).toMatchObject({ calls: 55, correct: 20 });
  expect(board('alltime')[0]).toMatchObject({ calls: 95, correct: 20 });
});

it('gives the same numbers as scoring the calls one by one', async () => {
  stored = calls('a', 37, 17);
  await updateStandings(NOW);
  const { n, correct, hitRate, baseline, low } = scoreCalls(stored);
  expect(board('alltime')[0]).toMatchObject({ calls: n, correct, hitRate, baseline, low });
});

it('takes the lock before reading or replacing anything, in one transaction', async () => {
  await updateStandings(NOW);
  expect(prisma.$transaction).toHaveBeenCalledTimes(1);
  const first = (mock) => mock.mock.invocationCallOrder[0];
  expect(first(prisma.$executeRaw)).toBeLessThan(first(prisma.$queryRaw));
  expect(first(prisma.$executeRaw)).toBeLessThan(first(prisma.leaderboardSnapshot.deleteMany));
});

it('grants the badge when earned and removes it once it is not', async () => {
  stored = calls('a', 120, 70);
  await updateStandings(NOW);
  expect(prisma.user.update).toHaveBeenCalledWith({
    where: { id: 'a' },
    data: {
      isVerified: true,
      verifiedReason: '58% right over 120 Blind Replay calls (always giving the most common answer: 33%)',
    },
  });
  expect(prisma.user.updateMany.mock.calls[0][0].where.id).toEqual({ notIn: ['a'] });

  prisma.user.update.mockClear();
  prisma.user.updateMany.mockClear();
  stored.push(...calls('a', 200, 0));
  await updateStandings(NOW);
  expect(prisma.user.update).not.toHaveBeenCalled();
  expect(prisma.user.updateMany).toHaveBeenCalledWith({
    where: { id: { notIn: [] }, OR: [{ isVerified: true }, { verifiedReason: { not: null } }] },
    data: { isVerified: false, verifiedReason: null },
  });
});

it('gives only the number of calls below 20', async () => {
  prisma.roundCall.findMany.mockResolvedValue(
    calls('a', 19, 19).map((c) => ({ correct: c.correct, round: { outcome: c.outcome } })),
  );
  expect(await recordFor('a')).toEqual({ n: 19 });
});

it('adds the record to the public stats, inside the snapshot', async () => {
  prisma.user.findUnique.mockResolvedValue({ id: 'a', virtualBalance: 0, holdings: [], trades: [] });
  prisma.roundCall.findMany.mockResolvedValue([{ correct: true, round: { outcome: 'UP' } }]);
  const res = await request(app).get('/api/social/users/a/stats');
  expect(res.body.snapshot.replay).toEqual({ n: 1 });
});
