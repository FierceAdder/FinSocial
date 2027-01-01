import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, render, screen, fireEvent } from '@testing-library/react';

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
vi.mock('../api/client', () => ({ default: api }));
vi.mock('../components/ReplayChart', () => ({ default: () => <div>chart</div> }));

import RoundCard from '../components/RoundCard';

const listeners = {};
const socket = {
  on: (event, fn) => { (listeners[event] ||= new Set()).add(fn); },
  off: (event, fn) => listeners[event]?.delete(fn),
  fire: (event, payload) => [...(listeners[event] || [])].forEach((fn) => fn(payload)),
};
const unplayed = { id: 'r1', horizon: 5, bars: [] };
const reveal = {
  ticker: 'TCS.NS', name: 'Tata Consultancy Services', sector: 'IT', cutDate: '2021-03-15', outcomeBars: [],
  returnPct: -3.21, outcome: 'DOWN', direction: 'UP', correct: false,
  crowd: { n: 9, up: 9, flat: 0, down: 0 }, model: null,
};
const room = {
  n: 1, up: 1, flat: 0, down: 0, countsMine: true,
  reasons: [{ id: 'k', direction: 'UP', reason: '<b>rising</b>', isMe: false, user: { firstName: 'Fin', lastName: 'Bot' } }],
};
let round;
const roomFetches = () => api.get.mock.calls.filter(([url]) => url.endsWith('/calls')).length;
const card = () => <RoundCard roundId="r1" channelId="c1" socket={socket} />;
const settle = (ms = 0) => act(() => vi.advanceTimersByTimeAsync(ms));

beforeEach(() => {
  vi.useFakeTimers();
  round = unplayed;
  api.post.mockReset().mockResolvedValue({ data: reveal });
  api.get.mockReset().mockImplementation(async (url) => ({ data: url.endsWith('/calls') ? room : round }));
});
afterEach(() => vi.useRealTimers());

describe('RoundCard', () => {
  it('never calls from the keyboard, even with several cards on screen', async () => {
    render(<>{card()}{card()}</>);
    await settle();
    ['1', '2', '3'].forEach((key) => fireEvent.keyDown(document.body, { key }));
    expect(api.post).not.toHaveBeenCalled();
    expect(screen.getAllByRole('button', { name: /^Up/ })[0]).not.toHaveAttribute('aria-keyshortcuts');
  });

  it('shows the result already saved when the call answers 409', async () => {
    api.post.mockRejectedValue({ response: { status: 409, data: { error: 'You have already called this round.' } } });
    render(card());
    await settle();
    round = { ...unplayed, reveal, reason: null };
    fireEvent.click(screen.getByRole('button', { name: /^Down/ }));
    await settle();
    expect(screen.getByText('You said Up. Tata Consultancy Services fell 3.2%.')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: /the price fell/ })).toHaveFocus();
    expect(screen.queryByText('You have already called this round.')).not.toBeInTheDocument();
  });

  it.each([
    ['the latest message is brought into view', false, 1],
    ['an older message is left where it is', true, 0],
  ])('once loaded, %s', async (_, newer, times) => {
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    render(
      <div className="tribe-messages">
        <div className="msg-row">{card()}</div>
        {newer && <div className="msg-row">later</div>}
      </div>,
    );
    await settle();
    expect(scroll).toHaveBeenCalledTimes(times);
    delete Element.prototype.scrollIntoView;
  });

  it('calls from the card for this room, shows the room, and refetches once for a burst', async () => {
    render(card());
    await settle();
    expect(roomFetches()).toBe(0);
    fireEvent.click(screen.getByRole('button', { name: /^Down/ }));
    await settle();
    expect(api.post).toHaveBeenCalledWith('/rounds/r1/call', { direction: 'DOWN', reason: null, channelId: 'c1' });
    expect(screen.getByText(/1 call from this room/)).toBeInTheDocument();
    expect(screen.getByText('<b>rising</b>')).toBeInTheDocument();
    expect(screen.getByText('Member')).toBeInTheDocument();
    expect(screen.queryByText(/What 9 players/)).not.toBeInTheDocument();

    act(() => {
      for (let i = 0; i < 5; i += 1) socket.fire('tribe:round_call', { roundId: 'r1' });
      socket.fire('tribe:round_call', { roundId: 'other' });
    });
    await settle(1500);
    expect(roomFetches()).toBe(2);
  });

  it('shows an already played round as one line until opened', async () => {
    round = { ...unplayed, reveal, reason: null };
    render(card());
    await settle();
    expect(screen.getByText('You said Up. Tata Consultancy Services fell 3.2%.')).toBeInTheDocument();
    expect(screen.queryByText('chart')).not.toBeInTheDocument();
    expect(roomFetches()).toBe(0);
    const show = screen.getByRole('button', { name: 'Show' });
    show.focus();
    fireEvent.click(show);
    await settle();
    expect(screen.getByRole('button', { name: 'Hide' })).toHaveFocus();
    expect(screen.getByText('chart')).toBeInTheDocument();
    expect(roomFetches()).toBe(1);
  });

  it('says so when the round is gone', async () => {
    api.get.mockRejectedValue({ response: { status: 404 } });
    render(card());
    await settle();
    expect(screen.getByText('This round is no longer available.')).toBeInTheDocument();
  });
});
