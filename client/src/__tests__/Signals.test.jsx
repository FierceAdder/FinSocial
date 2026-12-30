import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import { MemoryRouter, useNavigate } from 'react-router-dom';

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), delete: vi.fn() }));
vi.mock('../api/client', () => ({ default: api }));
const state = vi.hoisted(() => ({ user: { id: 'u1' }, unreadCount: 0, incrementUnread: () => {} }));
vi.mock('../store', () => {
  const useStore = (select) => (select ? select(state) : state);
  useStore.getState = () => state;
  return { default: useStore };
});
vi.mock('../hooks/useSocket', () => ({ useSocket: () => ({}) }));
vi.mock('../components/MarketChart', () => ({ default: () => null }));
vi.mock('../components/FinBot', () => ({ default: () => null }));
vi.mock('../components/NotificationPanel', () => ({ default: () => null }));

import SignalSummary from '../components/SignalSummary';
import Layout from '../components/Layout';
import Home from '../pages/Home';
import Stocks from '../pages/Stocks';
import { clearAppCache } from '../utils/appCache';

const model = {
  source: 'model', verdict: 'UP', confidence: 41, expectedSwing: 3.14, usualSwing: 2.4,
  swingLevel: 'wild', asOf: '2026-11-27T00:00:00.000Z',
};
const stock = (ticker) => ({
  id: ticker, ticker, displayTicker: ticker.slice(0, -3), name: ticker, price: 100, change: 1, changePct: 1,
  history: [], latestSignal: null,
});

beforeEach(() => {
  clearAppCache();
  api.get.mockReset();
});

describe('SignalSummary', () => {
  it('leads with the swing and calls the direction a weak guess', () => {
    const { container } = render(<SignalSummary signal={model} />);
    expect(container.textContent).toMatch(
      /About 6 times in 10, it moves less than 3\.1% \(up or down\) over 5 trading days\. For this share, 2\.4% is usual\..*Direction guess: Up, 41%\. No better than a coin toss between up and down\..*27 Nov 2026/,
    );
    expect(container.textContent).not.toMatch(/buy|sell/i);
  });

  it('shows no signal for an old row, and the reason when there cannot be one', () => {
    const old = render(<SignalSummary signal={{ source: 'ml', verdict: 'BUY', confidence: 78 }} />);
    expect(old.container.textContent).toBe('No signal');
    old.rerender(<SignalSummary signal={{ source: 'no_signal', reasoning: 'Not enough price history for NEW.NS' }} />);
    expect(old.container.textContent).toBe('No signalNot enough price history for NEW');
  });
});

describe('Home', () => {
  it('keeps the dashboard when the stocks and feed calls fail', async () => {
    api.get.mockImplementation((url) => {
      if (url === '/portfolio') return Promise.resolve({ data: { balance: 1000000, totalPnl: 0 } });
      if (url === '/stocks' || url === '/feed' || url === '/feed/trending') return Promise.reject(new Error('down'));
      return Promise.resolve({ data: [] });
    });
    render(<MemoryRouter><Home /></MemoryRouter>);
    expect(await screen.findByText('We could not load stocks.')).toBeTruthy();
    expect(await screen.findByText('We could not load the community feed.')).toBeTruthy();
    expect(screen.getByText('We could not load trending stocks.')).toBeTruthy();
    expect(screen.getByText('Virtual Balance')).toBeTruthy();
    expect(screen.queryByText('We could not load your dashboard.')).toBeNull();
  });
});

describe('Home trending', () => {
  it('says there are no trades instead of showing price gainers', async () => {
    api.get.mockImplementation((url) => {
      if (url === '/portfolio') return Promise.resolve({ data: { balance: 1000000, totalPnl: 0 } });
      if (url === '/stocks') return Promise.resolve({ data: [stock('AAA.NS')] });
      return Promise.resolve({ data: [] });
    });
    const { container } = render(<MemoryRouter><Home /></MemoryRouter>);
    expect(await screen.findByText('No trades in the last 7 days.')).toBeTruthy();
    expect(container.querySelector('.trending-item')).toBeNull();
  });
});

describe('Stocks', () => {
  it('ignores a late answer for the ticker the reader has left', async () => {
    const held = {};
    api.get.mockImplementation((url) => {
      const detail = url.match(/^\/stocks\/([^/]+)$/);
      if (detail) return new Promise((resolve) => { held[detail[1]] = () => resolve({ data: stock(detail[1]) }); });
      return Promise.resolve({ data: [] });
    });
    let go;
    const Probe = () => { go = useNavigate(); return null; };
    render(<MemoryRouter initialEntries={['/?ticker=AAA.NS']}><Stocks /><Probe /></MemoryRouter>);
    act(() => go('/?ticker=BBB.NS'));
    await act(async () => held['BBB.NS']());
    await act(async () => held['AAA.NS']());
    expect(screen.getByRole('heading', { name: 'BBB' })).toBeTruthy();
    expect(screen.getByText('No signal')).toBeTruthy();
  });
});

describe('Layout', () => {
  it('moves focus into the phone menu and back to its button', () => {
    api.get.mockResolvedValue({ data: {} });
    render(<MemoryRouter><Layout /></MemoryRouter>);
    const button = screen.getByRole('button', { name: 'Open menu' });
    fireEvent.click(button);
    expect(document.activeElement).toBe(screen.getByRole('link', { name: 'Home' }));
    fireEvent.click(button);
    expect(document.activeElement).toBe(button);
  });
});
