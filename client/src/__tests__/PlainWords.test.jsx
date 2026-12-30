import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import GLOSSARY from '../constants/glossary';

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
vi.mock('../api/client', () => ({ default: api }));
vi.mock('../store', () => ({ default: (select) => select({ user: { id: 'u1' } }) }));
vi.mock('../components/MarketChart', () => ({ default: () => null }));

import Portfolio from '../pages/Portfolio';
import Hindsight from '../pages/Hindsight';

const holding = { ticker: 'TCS.NS', displayTicker: 'TCS', sector: 'IT', qty: 2, avg: 100, ltp: 110, currentValue: 220, pnl: 20, pnlPct: 10 };
const bars = [{ date: '2026-10-01T00:00:00.000Z', open: 200, high: 200, low: 200, close: 200 }];
api.get.mockImplementation(async (url) => {
  if (url === '/portfolio') return { data: { balance: 1000000, totalPnl: 20, totalInvested: 200, holdings: [holding] } };
  if (url === '/trades/history') return { data: [] };
  if (url === '/market') return { data: { date: '2026-11-29' } };
  if (url === '/stocks') return { data: [{ ticker: 'RELIANCE.NS', displayTicker: 'RELIANCE', price: 100 }] };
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
      lakh: 'lakh', 'P&L': 'pnl', 'Avg cost': 'average-cost', 'market date': 'market-date',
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
});
