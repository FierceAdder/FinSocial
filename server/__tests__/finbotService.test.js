const mockDb = {
  chatMessage: { create: jest.fn(), count: jest.fn() },
  tribeChannel: { findUnique: jest.fn() },
};
jest.mock('@prisma/client', () => ({ PrismaClient: jest.fn(() => mockDb) }));
jest.mock('../src/utils/logger', () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn() }));
jest.mock('axios', () => ({ post: jest.fn() }));

let service;
let limiter;
let axios;
let emitted;

beforeEach(() => {
  jest.resetModules();
  jest.useFakeTimers();
  axios = require('axios');
  axios.post.mockReset().mockResolvedValue({ data: { reply: 'An IPO is a first sale of shares.', source: 'gemini' } });
  mockDb.chatMessage.create.mockReset().mockImplementation(async ({ data }) => ({ id: 'b1', ...data }));
  mockDb.chatMessage.count.mockReset().mockResolvedValue(0);
  mockDb.tribeChannel.findUnique.mockReset().mockImplementation(async ({ where }) => (
    { id: where.id, slug: where.id === 'lounge' ? 'beginners-lounge' : 'ipo-watch' }
  ));
  emitted = [];
  global.io = { to: (room) => ({ emit: (event, payload) => emitted.push({ room, event, payload }) }) };
  service = require('../src/services/finbotService');
  limiter = require('../src/middleware/aiLimiter');
});

afterEach(() => {
  jest.useRealTimers();
  delete global.io;
});

const say = (content, userId = 'u1', channelId = 'lounge') => (
  service.onRoomMessage({ channelId, userId, content, timestamp: new Date() })
);
const wait = (ms = 120000) => jest.advanceTimersByTimeAsync(ms);
const events = (name) => emitted.filter((e) => e.event === name);
const posted = () => events('receive_message');

it('posts one anonymous bot message for an @finbot mention and clears the writing line', async () => {
  await say('hey @FinBot what is an IPO', 'u1', 'ipo');
  expect(axios.post).toHaveBeenCalledTimes(1);
  expect(axios.post.mock.calls[0][1]).toEqual({ message: 'hey  what is an IPO', history: [] });
  expect(posted()).toHaveLength(1);
  expect(posted()[0]).toMatchObject({ room: 'ipo', payload: { isBot: true, userId: null, user: null } });
  expect(events('finbot:writing').map((e) => e.payload.writing)).toEqual([true, false]);
});

it('when the AI service fails, posts nothing and tells only the asker', async () => {
  axios.post.mockRejectedValue(new Error('ECONNREFUSED'));
  await say('@finbot hello', 'u1', 'ipo');
  expect(mockDb.chatMessage.create).not.toHaveBeenCalled();
  expect(events('finbot:notice')).toEqual([expect.objectContaining({ room: 'user:u1' })]);
  expect(events('finbot:notice')[0].payload.message).toMatch(/cannot answer/);
  expect(events('finbot:writing').at(-1).payload.writing).toBe(false);
});

it('a room mention spends the same hourly allowance, and the refusal is private', async () => {
  for (let i = 0; i < 20; i += 1) expect(await limiter.allow('u1')).toBe(true);
  await say('@finbot hello', 'u1', 'ipo');
  expect(axios.post).not.toHaveBeenCalled();
  expect(posted()).toHaveLength(0);
  expect(events('finbot:notice')[0]).toMatchObject({ room: 'user:u1', payload: { roomId: 'ipo' } });
  expect(events('finbot:notice')[0].payload.message).toMatch(/20 AI requests/);
});

it('answers a lounge question once after two minutes, even if the asker follows up', async () => {
  await say('what is a share?');
  await say('anyone there');
  await wait(119000);
  expect(posted()).toHaveLength(0);
  await wait(1000);
  expect(posted()).toHaveLength(1);
  await wait(600000);
  expect(posted()).toHaveLength(1);
});

it('a reply from another person cancels the answer', async () => {
  await say('what is a share?');
  await say('a slice of a company', 'u2');
  mockDb.chatMessage.count.mockResolvedValue(1);
  await wait();
  expect(axios.post).not.toHaveBeenCalled();
});

it('checks the database on firing, so a reply it never heard about still cancels', async () => {
  await say('what is a share?');
  mockDb.chatMessage.count.mockResolvedValue(1);
  await wait();
  expect(axios.post).not.toHaveBeenCalled();
  expect(mockDb.chatMessage.count.mock.calls[0][0].where).toMatchObject({
    isBot: false,
    roundId: null, // a round card is not a reply
    OR: [{ userId: { not: 'u1' } }, { content: { contains: '@finbot', mode: 'insensitive' } }],
  });
});

it('ignores other rooms and non-questions, keeps one waiting question per asker, stays quiet on failure', async () => {
  await say('what is an IPO?', 'u1', 'ipo');
  await say('hello all');
  await say('what is a share?');
  await say('and a bond?');
  axios.post.mockRejectedValue(new Error('down'));
  await wait();
  expect(axios.post).toHaveBeenCalledTimes(1);
  expect(posted()).toHaveLength(0);
  expect(events('finbot:notice')).toHaveLength(0);
});

it('caps automatic answers per hour', async () => {
  for (let i = 0; i < 12; i += 1) {
    await say('why?', `u${i}`);
    await wait();
  }
  expect(posted()).toHaveLength(10);
});

it('trims history and never passes the reply through when it is empty', async () => {
  axios.post.mockResolvedValue({ data: { reply: ' ' } });
  const history = Array.from({ length: 9 }, () => ({ role: 'system', content: 'x'.repeat(3000) }));
  const result = await service.askFinbot({ message: 'hi', history });
  expect(result).toMatchObject({ reply: null, source: 'unavailable' });
  const sent = axios.post.mock.calls[0][1].history;
  expect(sent).toHaveLength(6);
  expect(sent[0]).toEqual({ role: 'user', content: 'x'.repeat(2000) });
});

it('posts nothing when a person replies while the AI is working', async () => {
  mockDb.chatMessage.count.mockResolvedValueOnce(0).mockResolvedValueOnce(1);
  await say('what is a share?');
  await wait();
  expect(axios.post).toHaveBeenCalledTimes(1);
  expect(mockDb.chatMessage.create).not.toHaveBeenCalled();
});

it('an asker with no allowance left takes none of the hourly slots', async () => {
  for (let i = 0; i < 20; i += 1) await limiter.allow('spent');
  for (let i = 0; i < 12; i += 1) {
    await say('why?', 'spent');
    await wait();
  }
  for (let i = 0; i < 11; i += 1) {
    await say('why?', `u${i}`);
    await wait();
  }
  expect(posted()).toHaveLength(10);
});

it('a full hour of automatic answers costs the next asker nothing', async () => {
  for (let i = 0; i < 10; i += 1) {
    await say('why?', `u${i}`);
    await wait();
  }
  await say('why?', 'late');
  await wait();
  for (let i = 0; i < 20; i += 1) expect(await limiter.allow('late')).toBe(true);
});

it.each([
  ['succeeds', () => ({ data: { reply: 'ok' } })],
  ['fails', () => { throw new Error('down'); }],
])('runs one @finbot answer per user at a time, and frees it when the call %s', async (_name, outcome) => {
  let finish;
  axios.post.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }).then(outcome));
  const first = say('@finbot one', 'u1', 'ipo');
  await wait(0);
  await say('@finbot two', 'u1', 'ipo');
  expect(axios.post).toHaveBeenCalledTimes(1);
  expect(events('finbot:notice')[0]).toMatchObject({ room: 'user:u1' });
  expect(events('finbot:notice')[0].payload.message).toMatch(/still answering/);
  finish();
  await first;
  await say('@finbot three', 'u1', 'ipo');
  expect(axios.post).toHaveBeenCalledTimes(2);
  // The refused one cost nothing: two of twenty are spent.
  for (let i = 0; i < 18; i += 1) expect(await limiter.allow('u1')).toBe(true);
  expect(await limiter.allow('u1')).toBe(false);
});

it('an @finbot follow-up in the same room replaces the waiting lounge question', async () => {
  await say('what is a share?');
  await say('@finbot what is a share');
  await wait(600000);
  expect(axios.post).toHaveBeenCalledTimes(1);
  expect(posted()).toHaveLength(1);
});

it('an @finbot message in another room leaves the lounge question waiting', async () => {
  await say('what is a share?');
  await say('@finbot hello', 'u1', 'ipo');
  await wait();
  expect(posted().map((e) => e.room)).toEqual(['ipo', 'lounge']);
});
