import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), patch: vi.fn() }));
vi.mock('../api/client', () => ({ default: api }));

const state = vi.hoisted(() => ({
  user: { id: 'u1' }, setUnreadCount: () => {}, decrementUnread: () => {}, askFinBot: () => {},
}));
vi.mock('../store', () => ({ default: (select) => select(state) }));

const socket = vi.hoisted(() => ({ connected: true, on: vi.fn(), off: vi.fn(), emit: vi.fn() }));
vi.mock('../hooks/useSocket', () => ({ useSocket: () => socket }));

const sendChatMessage = vi.hoisted(() => vi.fn());
vi.mock('../utils/sendChatMessage', () => ({ sendChatMessage }));

const series = vi.hoisted(() => []);
vi.mock('lightweight-charts', () => ({
  ColorType: {}, CandlestickSeries: 1, BarSeries: 2, LineSeries: 3, AreaSeries: 4, HistogramSeries: 5,
  isUTCTimestamp: () => false, TickMarkType: {}, createSeriesMarkers: () => ({}),
  createChart: () => {
    const chart = {
      addSeries: () => { series.push(chart); return { setData: () => {} }; },
      removeSeries: () => {},
      subscribeCrosshairMove: () => {},
      unsubscribeCrosshairMove: () => {},
      applyOptions: () => {},
      priceScale: () => ({ applyOptions: () => {} }),
      timeScale: () => ({ fitContent: () => {} }),
      remove: () => {},
    };
    return chart;
  },
}));

import MarketChart from '../components/MarketChart';
import NotificationPanel from '../components/NotificationPanel';
import Portfolio from '../pages/Portfolio';
import Tribe from '../pages/Tribe';
import { clearAppCache } from '../utils/appCache';

beforeEach(() => {
  clearAppCache();
  api.get.mockReset();
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  Element.prototype.scrollIntoView = () => {};
});

describe('MarketChart', () => {
  it('draws the series again after a height change', () => {
    const data = [{ date: '2026-01-01', open: 1, high: 2, low: 1, close: 2, volume: 3 }];
    const view = render(<MarketChart data={data} height={300} />);
    const first = series.at(-1);
    view.rerender(<MarketChart data={data} height={220} />);
    expect(series.at(-1)).not.toBe(first);
  });
});

describe('NotificationPanel', () => {
  it('takes focus, closes on Escape and opens a price alert', async () => {
    api.get.mockResolvedValue({ data: [{
      id: 'n1', type: 'price_alert', title: 'TCS', body: 'crossed', payload: { ticker: 'TCS.NS' },
      createdAt: new Date().toISOString(), readAt: new Date().toISOString(),
    }] });
    const onClose = vi.fn();
    render(
      <MemoryRouter>
        <Routes>
          <Route path="/" element={<NotificationPanel open onClose={onClose} />} />
          <Route path="/app/stocks" element={<p>stock page</p>} />
        </Routes>
      </MemoryRouter>,
    );
    expect(document.activeElement).toBe(screen.getByLabelText('Close notifications'));
    fireEvent.keyDown(document.activeElement, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
    fireEvent.click(await screen.findByText('TCS'));
    expect(screen.getByText('stock page')).toBeTruthy();
  });
});

describe('Portfolio', () => {
  it('shows a retry, not an invented balance, when the request fails', async () => {
    api.get.mockRejectedValue(new Error('down'));
    render(<MemoryRouter><Portfolio /></MemoryRouter>);
    const retry = await screen.findByRole('button', { name: 'Try again' });
    expect(screen.queryByText(/10\.00L/)).toBeNull();
    api.get.mockResolvedValue({ data: { balance: 500000, holdings: [] } });
    fireEvent.click(retry);
    expect(await screen.findByText('₹5,00,000', { selector: 'dd' })).toBeTruthy();
  });
});

describe('Portfolio holding with no price', () => {
  it('says so, and why it cannot be sold, without inventing a price', async () => {
    api.get.mockResolvedValue({ data: {
      balance: 0, totalPnl: 0, totalInvested: 200,
      holdings: [{ ticker: 'X.NS', displayTicker: 'X', qty: 2, avg: 100, ltp: null, pnl: null, pnlPct: null, currentValue: 200 }],
    } });
    render(<MemoryRouter><Portfolio /></MemoryRouter>);
    expect(await screen.findAllByText('No price yet')).toHaveLength(3);
    expect(screen.getByText(/cannot be sold until one arrives/)).toBeTruthy();
    expect(screen.queryByText('₹100.00', { selector: 'td:nth-child(5)' })).toBeNull();
  });
});

describe('Tribe', () => {
  const rooms = [{ id: 'a', name: 'Alpha' }, { id: 'b', name: 'Beta' }];
  const failAfterSend = async (switchRoom) => {
    api.get.mockImplementation(async (url) => ({ data: url === '/tribe/channels' ? rooms : [] }));
    let finish;
    sendChatMessage.mockReturnValue(new Promise((resolve) => { finish = resolve; }));
    render(<Tribe />);
    const input = await screen.findByPlaceholderText(/Message #Alpha/);
    fireEvent.change(input, { target: { value: 'hello' } });
    fireEvent.submit(input.closest('form'));
    if (switchRoom) fireEvent.change(screen.getByLabelText('Room'), { target: { value: 'b' } });
    finish('Refused');
    return input;
  };

  it('puts a refused message back in the same room', async () => {
    const input = await failAfterSend(false);
    await waitFor(() => expect(input.value).toBe('hello'));
  });

  it('does not put it into another room', async () => {
    const input = await failAfterSend(true);
    await waitFor(() => expect(input.readOnly).toBe(false));
    expect(input.value).toBe('');
    expect(screen.queryByText('Refused')).toBeNull();
  });
});
