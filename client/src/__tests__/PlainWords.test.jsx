import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import GLOSSARY from '../constants/glossary';

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
vi.mock('../api/client', () => ({ default: api }));
vi.mock('../store', () => {
  const state = { user: { id: 'u1' } };
  return { default: Object.assign((select) => select(state), { getState: () => state }) };
});
vi.mock('../components/MarketChart', () => ({ default: () => null }));
vi.mock('../hooks/useSocket', () => ({ useSocket: () => null }));
vi.mock('../components/ReplayRound', () => ({ default: () => null }));

import Portfolio from '../pages/Portfolio';
import Hindsight from '../pages/Hindsight';
import Stocks from '../pages/Stocks';
import Signals from '../pages/Signals';
import Profile from '../pages/Profile';
import Tribe from '../pages/Tribe';
import Replay from '../pages/Replay';
import Home from '../pages/Home';
import TradeModal from '../components/TradeModal';

const holding = { ticker: 'TCS.NS', displayTicker: 'TCS', sector: 'IT', qty: 2, avg: 100, ltp: 110, currentValue: 220, pnl: 20, pnlPct: 10 };
const bars = [{ date: '2026-10-01T00:00:00.000Z', open: 200, high: 200, low: 200, close: 200 }];
const model = { source: 'model', verdict: 'UP', confidence: 41, expectedSwing: 3, usualSwing: 2, swingLevel: 'wild', asOf: '2026-11-27T00:00:00.000Z', rsi: 55, macd: 1 };
api.get.mockImplementation(async (url) => {
  if (url === '/portfolio') return { data: { balance: 1000000, totalPnl: 20, totalInvested: 200, holdings: [holding] } };
  if (url === '/trades/history') return { data: [] };
  if (url === '/market') return { data: { date: '2026-11-29' } };
  if (url === '/stocks') return { data: [{ id: 'r', ticker: 'RELIANCE.NS', displayTicker: 'RELIANCE', price: 100, changePct: 1, latestSignal: model }] };
  if (url === '/stocks/TCS.NS') return { data: { id: 't', ticker: 'TCS.NS', displayTicker: 'TCS', price: 100, change: 1, changePct: 1, pe: 20, high52: 120, low52: 80, volume: 5200000, latestSignal: model, history: [] } };
  if (url === '/stocks/TCS.NS/sentiment') return { data: { total: 0 } };
  if (url === '/alerts' || url === '/watchlist' || url.startsWith('/feed/follow') || url === '/feed/trending' || url === '/feed' || url === '/feed/news') return { data: [] };
  if (url === '/calls') return { data: { open: [], scored: [], consensus: [{ stockId: 's', displayTicker: 'TCS', buy: 2, sell: 1 }] } };
  if (url === '/tribe/channels') return { data: [{ id: 'c', slug: 'ipo', name: 'IPO Watch', description: 'Talk about IPO news and SIPs.' }] };
  if (url === '/rounds/me') return { data: { n: 20, correct: 9, hitRate: 0.45, baseline: 0.4, low: 0.26, high: 0.66 } };
  if (url.startsWith('/leaderboard')) return { data: [{ userId: 'u2', rank: 1, calls: 20, hitRate: 0.5, baseline: 0.4, user: { firstName: 'A', lastName: 'B' } }] };
  if (url === '/social/users/u1') return { data: { firstName: 'A', lastName: 'B', holdings: [{ id: 'h', totalQuantity: 1, averageCost: 100, stock: { displayTicker: 'TCS', price: 100 } }] } };
  if (url === '/social/users/u1/stats') return { data: { snapshot: { returnsPct: 1, replay: { n: 20, correct: 9, hitRate: 0.45, baseline: 0.4 } } } };
  return { data: { history: bars, price: 100 } };
});
api.post.mockResolvedValue({ data: {
  optimizedPortfolio: [{ ticker: 'TCS.NS', action: 'HOLD', currentAlloc: 100, targetAlloc: 100 }],
  optimization: { historyDays: 300, portfolioExpectedReturn: 0.1, portfolioVolatility: 0.2, sharpeRatio: 0.2, riskFreeRate: 0.06 },
} });

// Each word opens its own definition, and is marked only once on the page.
function opens(words) {
  Object.entries(words).forEach(([word, id]) => {
    const button = [...document.querySelectorAll('.term-button')].find((b) => b.textContent === word);
    fireEvent.click(button);
    expect(document.getElementById(button.getAttribute('aria-controls')).textContent).toBe(GLOSSARY[id]);
    expect(button.closest('a, label, button:not(.term-button)')).toBeNull();
  });
  expect(document.querySelectorAll('.term-button')).toHaveLength(Object.keys(words).length);
}

describe('plain words', () => {
  it('explains the words on Portfolio', async () => {
    render(<MemoryRouter><Portfolio /></MemoryRouter>);
    fireEvent.click(await screen.findByRole('button', { name: 'Compare a different mix' }));
    await screen.findByText(/safe deposit as 6% a year/);
    opens({
      'practice money': 'paper-trading', 'P&L': 'pnl', 'Avg cost': 'average-cost', 'market date': 'market-date',
      diversification: 'diversification', 'Sharpe ratio': 'sharpe',
    });
  });

  it('explains the words on Hindsight', async () => {
    render(<Hindsight />);
    await screen.findByText(/29 Nov 2026/);
    fireEvent.change(document.querySelector('input[type="date"]'), { target: { value: '2026-10-01' } });
    fireEvent.click(screen.getByRole('button', { name: 'Show past prices' }));
    fireEvent.click(await screen.findByRole('button', { name: 'See how it did' }));
    opens({ Hindsight: 'hindsight', 'market date': 'market-date', 'P&L': 'pnl', Candles: 'candlestick', volume: 'volume' });
  });

  const page = (element, path = '/') => render(<MemoryRouter initialEntries={[path]}>{element}</MemoryRouter>);
  const termNamed = (name) => screen.findByRole('button', { name });

  it('explains the words in the stock list', async () => {
    page(<Stocks />);
    await termNamed('NSE');
    opens({ NSE: 'nse', 'expected swing': 'expected-swing', 'market date': 'market-date' });
  });

  it('explains the words on one stock', async () => {
    page(<Stocks />, '/?ticker=TCS.NS');
    await termNamed('sentiment');
    await termNamed('BUY');
    opens({
      Candles: 'candlestick', 'market date': 'market-date', 'P/E': 'pe', '52-week': '52-week', Volume: 'volume',
      'expected swing': 'expected-swing', confidence: 'confidence', RSI: 'rsi', MACD: 'macd', sentiment: 'sentiment',
      BUY: 'buy-signal', SELL: 'sell-signal',
    });
  });

  it('explains the words on Signals, on both tabs', async () => {
    page(<Signals />);
    await termNamed('BUY');
    opens({ BUY: 'buy-signal', SELL: 'sell-signal' });
    fireEvent.click(screen.getByRole('button', { name: 'Model signals' }));
    await termNamed('hold');
    opens({ hold: 'hold', 'expected swing': 'expected-swing', confidence: 'confidence' });
  });

  it('explains the words on Profile', async () => {
    render(<MemoryRouter initialEntries={['/p/u1']}><Routes><Route path="/p/:userId" element={<Profile />} /></Routes></MemoryRouter>);
    await termNamed('portfolio');
    opens({
      'Blind Replay': 'blind-replay', Baseline: 'baseline', 'Practice trading': 'paper-trading',
      'Profit or loss': 'pnl', portfolio: 'portfolio',
    });
  });

  it('explains Tribe, IPO and SIP in the rooms', async () => {
    Element.prototype.scrollIntoView = vi.fn();
    page(<Tribe />);
    await termNamed('IPO');
    opens({ Tribe: 'tribe', IPO: 'ipo', SIPs: 'sip' });
  });

  it('explains the words on Blind Replay', async () => {
    page(<Replay />);
    await termNamed('Baseline');
    opens({ 'Blind Replay': 'blind-replay', Baseline: 'baseline' });
  });

  it('explains the words on Home and its leaderboard', async () => {
    page(<Home />);
    await termNamed('Baseline');
    opens({
      'practice money': 'paper-trading', 'P&L': 'pnl', Signals: 'expected-swing', confidence: 'confidence', sentiment: 'sentiment',
      'Blind Replay': 'blind-replay', Baseline: 'baseline',
    });
  });

  it('explains the words in the trade popup, and Escape closes only the definition', async () => {
    const onClose = vi.fn();
    render(<TradeModal stock={{ id: 't', displayTicker: 'TCS', price: 100, lastUpdated: '2026-11-27T00:00:00.000Z' }} onClose={onClose} />);
    await termNamed('practice trading');
    opens({ 'practice trading': 'paper-trading', 'Price on 27 Nov 2026': 'market-date' });
    fireEvent.keyDown(document.activeElement, { key: 'Escape' });
    expect(document.querySelector('.term-tip')).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
  });
});
