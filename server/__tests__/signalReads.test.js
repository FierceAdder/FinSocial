jest.mock('../src/utils/logger', () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn() }));
const mockPrisma = {
  signal: { findMany: jest.fn() },
  sentimentVote: { groupBy: jest.fn() },
  notification: { findMany: jest.fn(async () => []), count: jest.fn(async () => 0) },
};
jest.mock('../src/utils/prisma', () => mockPrisma);

const { getSignalsTop } = require('../src/controllers/feedController');
const { getNotifications, getUnreadCount } = require('../src/controllers/notificationsController');

const response = () => ({ set: jest.fn(), json: jest.fn(), status: jest.fn().mockReturnThis() });

test('the signal board counts votes when asked, not when the signal was made', async () => {
  mockPrisma.signal.findMany.mockResolvedValue([
    { stockId: 'a', expectedSwing: 3, sentimentTotal: 0 }, { stockId: 'b', expectedSwing: 2 },
  ]);
  mockPrisma.sentimentVote.groupBy.mockResolvedValue([
    { stockId: 'a', vote: 'bullish', _count: { vote: 2 } }, { stockId: 'a', vote: 'bearish', _count: { vote: 1 } },
  ]);
  const res = response();
  await getSignalsTop({ query: {} }, res);
  expect(res.json.mock.calls[0][0].signals).toEqual([
    expect.objectContaining({ stockId: 'a', sentimentTotal: 3, communityScore: 67 }),
    expect.objectContaining({ stockId: 'b', sentimentTotal: 0, communityScore: null }),
  ]);
});

test('the list and the unread count both leave out alerts from the previous model', async () => {
  const req = { user: { userId: 'u1' } };
  await getNotifications(req, response());
  await getUnreadCount(req, response());
  const [[list]] = mockPrisma.notification.findMany.mock.calls;
  const [[count]] = mockPrisma.notification.count.mock.calls;
  expect(list.where.OR).toHaveLength(2);
  expect(count.where).toEqual({ ...list.where, readAt: null });
});
