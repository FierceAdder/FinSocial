jest.mock('@prisma/client', () => {
  const client = { chatMessage: { create: jest.fn() }, tribeChannel: { findUnique: jest.fn() } };
  return { PrismaClient: jest.fn(() => client) };
});
jest.mock('socket.io', () => {
  const io = { use: jest.fn(), on: jest.fn(), to: jest.fn(() => ({ emit: jest.fn() })) };
  return { Server: jest.fn(() => io) };
});
jest.mock('../src/utils/logger', () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn() }));

const { PrismaClient } = require('@prisma/client');
const { Server } = require('socket.io');
const { parseChatMessage, allowSend } = require('../src/utils/chatMessage');
const attach = require('../src/socket');

const prisma = new PrismaClient();

describe('parseChatMessage', () => {
  it('rejects malformed payloads', () => {
    expect(parseChatMessage(undefined)).toBeNull();
    expect(parseChatMessage(null)).toBeNull();
    expect(parseChatMessage({ content: 'hi' })).toBeNull();
    expect(parseChatMessage({ roomId: 7, content: 'hi' })).toBeNull();
    expect(parseChatMessage({ roomId: 'r1', content: 42 })).toBeNull();
    expect(parseChatMessage({ roomId: 'r1', content: '   ' })).toBeNull();
    expect(parseChatMessage({ roomId: 'r1', content: 'x'.repeat(2001) })).toBeNull();
  });

  it('trims a good message', () => {
    expect(parseChatMessage({ roomId: 'r1', content: ' hi ' })).toEqual({ roomId: 'r1', text: 'hi' });
  });
});

describe('allowSend', () => {
  it('allows 10 messages per 10 seconds per user', () => {
    for (let i = 0; i < 10; i += 1) expect(allowSend('a', 1000 + i)).toBe(true);
    expect(allowSend('a', 2000)).toBe(false);
    expect(allowSend('b', 2000)).toBe(true);
    expect(allowSend('a', 11000)).toBe(true);
  });
});

describe('socket handlers', () => {
  let handlers;
  let socket;
  let userNo = 0;

  beforeEach(() => {
    jest.clearAllMocks();
    handlers = {};
    userNo += 1;
    socket = {
      user: { userId: `u${userNo}` },
      rooms: new Set(['r1']),
      join: jest.fn(),
      leave: jest.fn(),
      emit: jest.fn(),
      to: jest.fn(() => ({ emit: jest.fn() })),
      on: (event, fn) => { handlers[event] = fn; },
    };
    attach({});
    const io = Server.mock.results.at(-1).value;
    io.on.mock.calls.at(-1)[1](socket);
    prisma.chatMessage.create.mockResolvedValue({ id: 'm1', content: 'hi' });
  });

  it.each([undefined, null, 5, 'x', {}, () => {}])('send_message survives %p and saves nothing', async (data) => {
    await expect(handlers.send_message(data)).resolves.toBeUndefined();
    expect(prisma.chatMessage.create).not.toHaveBeenCalled();
  });

  it('other handlers survive missing or malformed payloads', async () => {
    for (const data of [undefined, null, 5, {}, { roomId: ['r1'] }]) {
      await handlers.join_room(data);
      handlers.leave_room(data);
      handlers['tribe:typing'](data);
    }
    expect(socket.join).toHaveBeenCalledTimes(1); // the personal room on connect
    expect(socket.leave).not.toHaveBeenCalled();
    expect(socket.to).not.toHaveBeenCalled();
  });

  it('saves and acknowledges a message from a joined room', async () => {
    const ack = jest.fn();
    await handlers.send_message({ roomId: 'r1', content: 'hi' }, ack);
    expect(ack).toHaveBeenCalledWith({ ok: true, id: 'm1' });
  });

  it('refuses a room that was not joined', async () => {
    const ack = jest.fn();
    await handlers.send_message({ roomId: 'r2', content: 'hi' }, ack);
    expect(ack).toHaveBeenCalledWith({ ok: false, error: expect.any(String) });
    expect(prisma.chatMessage.create).not.toHaveBeenCalled();
  });

  it('refuses the eleventh message in the window', async () => {
    const ack = jest.fn();
    for (let i = 0; i < 11; i += 1) await handlers.send_message({ roomId: 'r1', content: 'hi' }, ack);
    expect(prisma.chatMessage.create).toHaveBeenCalledTimes(10);
    expect(ack).toHaveBeenLastCalledWith({ ok: false, error: expect.any(String) });
  });

  it('acknowledges a database failure instead of rejecting', async () => {
    prisma.chatMessage.create.mockRejectedValue(new Error('db down'));
    const ack = jest.fn();
    await handlers.send_message({ roomId: 'r1', content: 'hi' }, ack);
    expect(ack).toHaveBeenCalledWith({ ok: false, error: expect.any(String) });
  });
});
