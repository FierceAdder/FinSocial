const mockFindMany = jest.fn();
jest.mock('@prisma/client', () => ({
  PrismaClient: jest.fn(() => ({ chatMessage: { findMany: mockFindMany } })),
}));
jest.mock('bull', () => jest.fn());

const { getMessages } = require('../src/controllers/tribeController');

describe('getMessages', () => {
  it('returns the newest 200 messages, oldest first', async () => {
    const all = Array.from({ length: 250 }, (_, i) => ({ id: i, timestamp: i }));
    mockFindMany.mockImplementation(async ({ orderBy, take }) => (
      orderBy.timestamp === 'desc' ? [...all].reverse() : [...all]
    ).slice(0, take));
    const res = { json: jest.fn(), status: jest.fn().mockReturnThis() };

    await getMessages({ params: { channelId: 'c1' } }, res);

    const ids = res.json.mock.calls[0][0].map((m) => m.id);
    expect(ids).toHaveLength(200);
    expect(ids[0]).toBe(50);
    expect(ids[199]).toBe(249);
  });
});
