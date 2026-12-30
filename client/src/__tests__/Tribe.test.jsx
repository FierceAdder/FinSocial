import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, render, screen, fireEvent, waitFor } from '@testing-library/react';

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
vi.mock('../api/client', () => ({ default: api }));

const state = vi.hoisted(() => ({ user: { id: 'u1' } }));
vi.mock('../store', () => ({ default: (select) => select(state) }));

const socket = vi.hoisted(() => {
  const listeners = {};
  return {
    connected: true,
    listeners,
    on: (event, fn) => { (listeners[event] ||= new Set()).add(fn); },
    off: (event, fn) => listeners[event]?.delete(fn),
    emit: vi.fn(),
    fire: (event, payload) => [...(listeners[event] || [])].forEach((fn) => fn(payload)),
  };
});
vi.mock('../hooks/useSocket', () => ({ useSocket: () => socket }));

const sendChatMessage = vi.hoisted(() => vi.fn());
vi.mock('../utils/sendChatMessage', () => ({ sendChatMessage }));

import Tribe from '../pages/Tribe';
import FinBotMessage from '../components/FinBotMessage';
import { clearAppCache } from '../utils/appCache';

const rooms = [{ id: 'a', name: 'Alpha' }, { id: 'b', name: 'Beta' }];
const msg = (id, extra) => ({
  id, channelId: 'a', content: `text ${id}`, timestamp: `2026-12-30T10:0${id}:00Z`,
  userId: 'u2', user: { id: 'u2', firstName: 'Asha', lastName: 'K' }, ...extra,
});
let history;

beforeEach(() => {
  clearAppCache();
  history = [msg(1)];
  socket.connected = true;
  socket.emit.mockReset();
  api.post.mockReset();
  api.get.mockReset().mockImplementation(async (url) => ({ data: url.endsWith('/channels') ? rooms : history }));
  Element.prototype.scrollIntoView = () => {};
});

const open = async () => {
  render(<Tribe />);
  await screen.findByText('text 1');
};
const type = (text) => {
  fireEvent.change(screen.getByPlaceholderText(/Message #Alpha/), { target: { value: text } });
  fireEvent.click(screen.getByRole('button', { name: 'Send message' }));
};

describe('Tribe', () => {
  it('leaves @finbot to the server', async () => {
    sendChatMessage.mockResolvedValue(null);
    await open();
    type('@finbot what is an IPO');
    await waitFor(() => expect(sendChatMessage).toHaveBeenCalled());
    expect(api.post).not.toHaveBeenCalled();
  });

  it('labels bot messages and shows the writing line only while FinBot works', async () => {
    history = [msg(1), msg(2, { isBot: true, userId: null, user: null, content: '**bold** answer' })];
    await open();
    expect(screen.getByText('FinBot, automated')).toBeInTheDocument();
    expect(screen.getByText('bold').tagName).toBe('STRONG');
    act(() => socket.fire('finbot:writing', { roomId: 'a', writing: true }));
    expect(screen.getByText('FinBot is writing')).toBeInTheDocument();
    act(() => socket.fire('finbot:writing', { roomId: 'a', writing: false }));
    expect(screen.queryByText('FinBot is writing')).not.toBeInTheDocument();
  });

  it('says which room a failed message was meant for after the user moved on', async () => {
    let finish;
    sendChatMessage.mockReturnValue(new Promise((resolve) => { finish = resolve; }));
    await open();
    type('hello');
    fireEvent.click(screen.getByRole('button', { name: /Beta/ }));
    await act(async () => finish('The server did not reply.'));
    expect(screen.getByRole('alert')).toHaveTextContent('Your message to #Alpha was not sent: "hello"');
  });

  it('shows the real connection and fetches missed messages once after a reconnect', async () => {
    await open();
    socket.connected = false;
    act(() => socket.fire('disconnect'));
    expect(screen.getByText('Offline')).toBeInTheDocument();

    history = [msg(1), msg(2)];
    socket.connected = true;
    socket.emit.mockImplementation((event, _id, ack) => event === 'join_room' && ack?.());
    await act(async () => socket.fire('connect'));
    expect(screen.getByText('Live')).toBeInTheDocument();
    expect(await screen.findByText('text 2')).toBeInTheDocument();
    expect(screen.getAllByText('text 1')).toHaveLength(1);
  });

  it('renders bot text without HTML, script links or remote images', () => {
    const { container } = render(
      <FinBotMessage role="bot" content={'<script>alert(1)</script>\n\n<img src=x onerror=alert(1)>\n\n[go](javascript:alert(1)) ![p](https://e.example/p.png)'} />,
    );
    expect(container.querySelector('script, img')).toBeNull();
    expect(container.querySelector('a').getAttribute('href')).toBe('');
  });
});
