import { describe, it, expect, vi } from 'vitest';
import { sendChatMessage } from './sendChatMessage';

const socketReplying = (reply) => ({ connected: true, timeout: () => ({ emitWithAck: reply }) });

describe('sendChatMessage', () => {
  it('returns null when the server saved the message', async () => {
    const socket = socketReplying(vi.fn().mockResolvedValue({ ok: true, id: 'm1' }));
    expect(await sendChatMessage(socket, 'r1', 'hi')).toBeNull();
  });

  it('returns the server sentence on refusal', async () => {
    const socket = socketReplying(vi.fn().mockResolvedValue({ ok: false, error: 'Too fast.' }));
    expect(await sendChatMessage(socket, 'r1', 'hi')).toBe('Too fast.');
  });

  it('returns a sentence when nothing arrives', async () => {
    const socket = socketReplying(vi.fn().mockRejectedValue(new Error('timeout')));
    expect(await sendChatMessage(socket, 'r1', 'hi')).toMatch(/did not reply/);
  });

  it('does not emit while offline', async () => {
    const emit = vi.fn();
    expect(await sendChatMessage({ ...socketReplying(emit), connected: false }, 'r1', 'hi')).toMatch(/offline/);
    expect(await sendChatMessage(null, 'r1', 'hi')).toMatch(/offline/);
    expect(emit).not.toHaveBeenCalled();
  });
});
