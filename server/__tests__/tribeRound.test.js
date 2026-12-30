process.env.JWT_SECRET = 'test_secret_for_ci_only_not_production';

jest.mock('@prisma/client', () => {
  const model = (...methods) => Object.fromEntries(methods.map((m) => [m, jest.fn()]));
  const client = {
    user: model('findUnique', 'updateMany', 'update'),
    tribeChannel: model('findUnique'),
    chatMessage: model('findFirst', 'findMany', 'count', 'create'),
    stock: model('findMany'),
    stockHistory: model('count', 'findMany'),
    replayRound: model('findUnique', 'findFirst', 'create'),
    roundCall: model('findUnique', 'findMany', 'create', 'groupBy'),
    oosPrediction: model('findFirst'),
  };
  return { PrismaClient: jest.fn(() => client) };
});
jest.mock('bull', () => jest.fn(() => ({ add: jest.fn(), process: jest.fn(), on: jest.fn() })));
jest.mock('../src/utils/logger', () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn() }));
jest.mock('../src/services/roundService', () => ({
  ...jest.requireActual('../src/services/roundService'),
  createRound: jest.fn(),
}));

const request = require('supertest');
const jwt = require('jsonwebtoken');
const { PrismaClient } = require('@prisma/client');
const app = require('../src/app');
const { createRound } = require('../src/services/roundService');

const prisma = new PrismaClient();
const as = (userId) => ({ Authorization: `Bearer ${jwt.sign({ userId }, process.env.JWT_SECRET)}` });
const ID = '4f8c1a2e-9b7d-4c3a-8e21-5d6f7a8b9c0d';
const ANSWER = /TCS|Tata|sector|ticker|cutDate|2021|outcome|returnPct|3\.21|bars/i;
const round = {
  id: ID, stockId: 's1', cutDate: new Date('2021-03-15'), bars: [{ i: 0 }], outcomeBars: [{ i: 90 }],
  returnPct: 3.21, outcome: 'UP', stock: { ticker: 'TCS.NS', name: 'Tata Consultancy Services', sector: 'IT' },
};

let rows; // the saved messages, so the limits are checked against what was really posted
let events;
const matches = (m, where) => Object.entries(where).every(([key, want]) => {
  if (want?.gt) return m[key] > want.gt;
  if (want?.gte) return m[key] >= want.gte;
  if (want && typeof want === 'object') return m[key] !== want.not;
  return m[key] === want;
});

const start = (user = 'u1', room = '00000000-0000-4000-8000-0000000000c1') => request(app).post(`/api/tribe/channels/${room}/rounds`).set(as(user));
const split = (user = 'u1', room = '00000000-0000-4000-8000-0000000000c1') => request(app).get(`/api/tribe/channels/${room}/rounds/${ID}/calls`).set(as(user));
const call = (user, body) => request(app).post(`/api/rounds/${ID}/call`).set(as(user)).send(body);
const posted = (channelId = '00000000-0000-4000-8000-0000000000c1', minutesAgo = 10, userId = 'u1') => rows.push({
  id: `m${rows.length}`, channelId, userId, roundId: ID, timestamp: new Date(Date.now() - minutesAgo * 60000),
});

beforeEach(() => {
  jest.resetAllMocks();
  rows = [];
  events = [];
  global.io = { to: (roomId) => ({ emit: (name, data) => events.push({ roomId, name, data }) }) };
  createRound.mockResolvedValue(round);
  prisma.user.findUnique.mockResolvedValue({ pendingRoundId: 'pending-1' });
  prisma.tribeChannel.findUnique.mockImplementation(async ({ where }) => ({ id: where.id }));
  prisma.chatMessage.findFirst.mockImplementation(async ({ where }) => rows.find((m) => matches(m, where)) ?? null);
  prisma.chatMessage.count.mockImplementation(async ({ where }) => rows.filter((m) => matches(m, where)).length);
  prisma.chatMessage.create.mockImplementation(async ({ data }) => {
    const row = { id: `m${rows.length}`, isBot: false, pollId: null, timestamp: new Date(), ...data };
    rows.push(row);
    return { ...row, user: { id: data.userId, firstName: 'Asha', lastName: 'Rao' } };
  });
  prisma.replayRound.findUnique.mockResolvedValue(round);
  prisma.roundCall.create.mockImplementation(async ({ data }) => data);
  prisma.roundCall.groupBy.mockResolvedValue([{ direction: 'UP', _count: { _all: 2 } }]);
});

it('posts only the round id, over the socket and in history', async () => {
  const res = await start();
  expect(res.status).toBe(201);
  expect(res.body.message).toMatchObject({ channelId: '00000000-0000-4000-8000-0000000000c1', roundId: ID, content: 'Started a Blind Replay round' });
  expect(events).toEqual([expect.objectContaining({ roomId: '00000000-0000-4000-8000-0000000000c1', name: 'receive_message' })]);

  prisma.chatMessage.findMany.mockImplementation(async () => [...rows]);
  const history = await request(app).get('/api/tribe/channels/c1/messages').set(as('u2'));
  expect(history.body[0].roundId).toBe(ID);
  expect(Object.keys(prisma.chatMessage.findMany.mock.calls[0][0].include).sort()).toEqual(['poll', 'user']);
  for (const raw of [res.text, history.text, JSON.stringify(events)]) expect(raw).not.toMatch(ANSWER);
});

it('leaves the starter\'s pending round alone', async () => {
  createRound.mockResolvedValue(null);
  prisma.replayRound.findFirst.mockResolvedValue(round);
  expect((await start()).status).toBe(201);
  expect(prisma.replayRound.findFirst.mock.calls[0][0].where).toMatchObject({
    id: { not: 'pending-1' }, calls: { none: { userId: 'u1' } }, messages: { none: { channelId: '00000000-0000-4000-8000-0000000000c1' } },
  });
  expect(prisma.user.update).not.toHaveBeenCalled();
  expect(prisma.user.updateMany).not.toHaveBeenCalled();
});

describe('limits, each refused to the asker only', () => {
  const refused = (res, text) => {
    expect(res.status).toBe(429);
    expect(res.body.error).toMatch(text);
    expect(events).toEqual([]);
    expect(createRound).not.toHaveBeenCalled();
  };

  it('a second round within minutes in the same room', async () => {
    posted('00000000-0000-4000-8000-0000000000c1', 2, 'u2');
    refused(await start(), /few minutes ago/);
  });

  it('a fourth round by one person in an hour', async () => {
    ['a', 'b', 'd'].forEach((room) => posted(room, 20));
    refused(await start(), /3 rounds/);
  });

  it('a seventh round in one room in an hour', async () => {
    for (let i = 0; i < 6; i += 1) posted('00000000-0000-4000-8000-0000000000c1', 20, `other${i}`);
    refused(await start(), /plenty of rounds/);
  });

  it('two starts at the same moment post one round', async () => {
    const results = await Promise.all([start('u1'), start('u2')]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 429]);
    expect(rows).toHaveLength(1);
  });
});

it('refuses the split and reasons before calling', async () => {
  posted();
  prisma.roundCall.findUnique.mockResolvedValue(null);
  const res = await split();
  expect(res.status).toBe(403);
  expect(res.body).toEqual({ error: expect.any(String) });
  expect(prisma.roundCall.findMany).not.toHaveBeenCalled();
});

it('refuses a round that was not posted in this room', async () => {
  posted('00000000-0000-4000-8000-0000000000c2');
  prisma.roundCall.findUnique.mockResolvedValue({ channelId: '00000000-0000-4000-8000-0000000000c2' });
  expect((await split('u1', '00000000-0000-4000-8000-0000000000c1')).status).toBe(404);
  expect(prisma.roundCall.findMany).not.toHaveBeenCalled();
});

it('counts and quotes only calls made from this room\'s card', async () => {
  posted();
  prisma.roundCall.findUnique.mockResolvedValue({ channelId: null });
  prisma.roundCall.findMany.mockResolvedValue([
    { id: 'k', userId: 'u2', direction: 'UP', reason: 'rising', user: { firstName: 'Bala', lastName: 'K', isVerified: false } },
  ]);
  const { body } = await split();
  expect(body).toMatchObject({ n: 2, up: 2, flat: 0, down: 0, countsMine: false });
  expect(body.reasons).toEqual([expect.objectContaining({ reason: 'rising', isMe: false })]);
  expect(body.reasons[0].userId).toBeUndefined();
  expect(prisma.roundCall.groupBy.mock.calls[0][0].where).toEqual({ roundId: ID, channelId: '00000000-0000-4000-8000-0000000000c1' });
  expect(prisma.roundCall.findMany.mock.calls[0][0].where).toMatchObject({ roundId: ID, channelId: '00000000-0000-4000-8000-0000000000c1' });
});

it('two people calling at once: both saved for the room, which hears the round id and nothing else', async () => {
  posted();
  const results = await Promise.all([
    call('u1', { direction: 'UP', reason: 'secret reason', channelId: '00000000-0000-4000-8000-0000000000c1' }),
    call('u2', { direction: 'DOWN', channelId: '00000000-0000-4000-8000-0000000000c1' }),
  ]);
  expect(results.map((r) => r.status)).toEqual([200, 200]);
  expect(prisma.roundCall.create.mock.calls.map(([{ data }]) => data.channelId)).toEqual(['00000000-0000-4000-8000-0000000000c1', '00000000-0000-4000-8000-0000000000c1']);
  const sent = { roomId: '00000000-0000-4000-8000-0000000000c1', name: 'tribe:round_call', data: { roundId: ID } };
  expect(events).toEqual([sent, sent]);
});

it('does not count a call for a room that never had the round', async () => {
  expect((await call('u1', { direction: 'UP', channelId: '00000000-0000-4000-8000-0000000000c9' })).status).toBe(200);
  expect(prisma.roundCall.create.mock.calls[0][0].data.channelId).toBeUndefined();
  expect(events).toEqual([]);
});

it('refuses a room id the database cannot hold', async () => {
  const res = await call('u1', { direction: 'UP', channelId: 'c\0' });
  expect(res.status).toBe(400);
  expect(prisma.chatMessage.findFirst).not.toHaveBeenCalled();
});
