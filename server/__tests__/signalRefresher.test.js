jest.mock('../src/utils/logger', () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn() }));
const mockQueueAdd = jest.fn(() => Promise.resolve());
jest.mock('../src/jobs/index', () => ({ notificationQueue: { add: (...a) => mockQueueAdd(...a) } }));
const mockPost = jest.fn();
jest.mock('../src/utils/serviceUrls', () => ({ mlBaseUrl: () => 'http://ml', internalPost: (...a) => mockPost(...a) }));

// A small in-memory database, so the tests check what ends up stored.
const mockDb = { signals: [], votes: [], notifications: [], transactions: [] };
jest.mock('../src/utils/prisma', () => ({
  $transaction: async (ops) => {
    mockDb.transactions.push(ops.length);
    for (const op of ops) await op();
  },
  stock: { findMany: async () => [{ id: 's1', ticker: 'RELIANCE.NS' }] },
  signal: {
    findFirst: async () => mockDb.signals.at(-1) ?? null,
    // Lazy, like Prisma: nothing happens until the transaction runs it.
    deleteMany: () => async () => { mockDb.signals = []; },
    create: ({ data }) => async () => { mockDb.signals.push(data); },
  },
  sentimentVote: { groupBy: async () => mockDb.votes },
  watchlistItem: { findMany: async () => [{ userId: 'u1' }] },
  notification: { create: async ({ data }) => { mockDb.notifications.push(data); return { id: 'n', ...data }; } },
}));

const { refreshAllSignals } = require('../src/services/signalRefresher');

const prediction = (level = 'usual', call = 'DOWN') => ({
  data: {
    as_of: '2026-11-27',
    direction: { call, up: 0.25, flat: 0.34, down: 0.41 },
    swing: { expected_pct: 3.14, usual_pct: 2.4, level },
    model_version: 6,
    reasoning: 'Expected swing about 3.1%.',
    technicals: { rsi: 50, macd: 0 },
  },
});
const refused = (status) => Object.assign(new Error('refused'), {
  response: { status, data: { error: 'No prediction for RELIANCE.NS: prices stop on 2026-01-01' } },
});

beforeEach(() => {
  Object.assign(mockDb, { signals: [], votes: [], notifications: [], transactions: [] });
  mockPost.mockReset();
});

const refresh = async (answer) => {
  if (answer instanceof Error) mockPost.mockRejectedValueOnce(answer);
  else mockPost.mockResolvedValueOnce(answer);
  await refreshAllSignals();
};

test('community votes are stored beside the model numbers and change none of them', async () => {
  await refresh(prediction());
  const without = mockDb.signals[0];
  mockDb.votes = [{ vote: 'bullish', _count: { vote: 9 } }, { vote: 'bearish', _count: { vote: 1 } }];
  await refresh(prediction());
  const [withVotes] = mockDb.signals;
  expect(without).toMatchObject({
    source: 'model', verdict: 'DOWN', confidence: 41, expectedSwing: 3.14, usualSwing: 2.4,
    swingLevel: 'usual', asOf: new Date('2026-11-27'), modelVersion: '6',
    reasoning: 'Expected swing about 3.1%.', communityScore: null, sentimentTotal: 0,
  });
  expect(withVotes).toEqual({ ...without, communityScore: 90, sentimentTotal: 10 });
  expect(mockDb.transactions).toEqual([2, 2]);
});

test('watchers hear of a change to wild once, about size and not direction', async () => {
  await refresh(prediction('usual'));
  await refresh(prediction('wild'));
  await refresh(prediction('wild', 'UP'));
  expect(mockDb.notifications).toHaveLength(1);
  expect(mockDb.notifications[0].title).toBe('Bigger moves than usual expected: RELIANCE');
  expect(mockDb.notifications[0].body).not.toMatch(/\b(buy|sell|up|down)\b/i);
  expect(mockQueueAdd).toHaveBeenCalledTimes(1);
});

test('a direction change alone and a first prediction send nothing', async () => {
  await refresh(prediction('wild', 'UP'));
  await refresh(prediction('wild', 'DOWN'));
  expect(mockDb.notifications).toEqual([]);
});

test('a failed prediction keeps the last signal and a 422 replaces it with the reason', async () => {
  await refresh(prediction('wild'));
  const kept = mockDb.signals[0];
  await refresh(refused(500));
  expect(mockDb.signals).toEqual([kept]);
  await refresh(refused(422));
  expect(mockDb.signals).toEqual([expect.objectContaining({
    source: 'no_signal', reasoning: expect.stringContaining('prices stop on'),
  })]);
  expect(mockDb.signals[0].expectedSwing).toBeUndefined();
  await refresh(prediction('wild'));
  expect(mockDb.notifications).toEqual([]); // it was wild before the gap, so nothing changed
});
