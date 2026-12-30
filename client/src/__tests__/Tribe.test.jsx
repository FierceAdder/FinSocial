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
  it('creates one poll on a double Enter, and reports a failure in the room if the form was closed', async () => {
    let fail;
    api.post.mockReturnValue(new Promise((_, reject) => { fail = reject; }));
    await open();
    fireEvent.click(screen.getByRole('button', { name: /Create Poll/ }));
    fireEvent.change(screen.getByLabelText('Poll Question'), { target: { value: 'Up or down?' } });
    fireEvent.change(screen.getByLabelText(/^Options/), { target: { value: 'Up, Down' } });
    const form = screen.getByLabelText('Poll Question').closest('form');
    fireEvent.submit(form);
    fireEvent.submit(form);
    expect(api.post).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    await act(async () => fail(new Error('down')));
    expect(screen.getByRole('alert')).toHaveTextContent('Your poll for #Alpha was not created.');
  });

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
    expect(screen.queryByText('Show the full message')).not.toBeInTheDocument();
  });

  it('shortens a long unsent message and keeps the whole of it readable', async () => {
    let finish;
    sendChatMessage.mockReturnValue(new Promise((resolve) => { finish = resolve; }));
    await open();
    const long = 'x'.repeat(2000);
    type(long);
    fireEvent.click(screen.getByRole('button', { name: /Beta/ }));
    await act(async () => finish('The server did not reply.'));
    expect(screen.getByRole('alert')).toHaveTextContent(`"${'x'.repeat(80)}..."`);
    expect(screen.getByText('Show the full message')).toBeInTheDocument();
    expect(screen.getByText(long)).toBeInTheDocument();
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
    expect(container.querySelector('a')).toBeNull();
    expect(container).toHaveTextContent('go (javascript:alert(1))');
  });

  it.each(['bot', 'assistant'])('never makes a link clickable and never hides where it points (%s)', (role) => {
    const { container } = render(
      <FinBotMessage
        role={role}
        content={[
          '[Verify your account](https://evil.example/a)',
          '<https://auto.example/b>',
          'https://bare.example/c',
          '<help@mail.example>',
          '[by reference][r]',
          '[![logo](https://img.example/i.png)](https://wrapped.example/d)',
          '[r]: https://ref.example/e',
        ].join('\n\n')}
      />,
    );
    expect(container.querySelector('a, img')).toBeNull();
    const text = container.textContent;
    expect(text).toContain('Verify your account (https://evil.example/a)');
    expect(text.split('https://auto.example/b')).toHaveLength(2);
    expect(text).toContain('https://bare.example/c');
    expect(text).toContain('help@mail.example');
    expect(text).toContain('by reference (https://ref.example/e)');
    expect(text).toContain('(https://wrapped.example/d)');
  });
});
