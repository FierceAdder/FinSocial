import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';

const api = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock('../api/client', () => ({ default: api }));
vi.mock('../store', () => ({ default: (select) => select({ user: { id: 'u1' } }) }));
vi.mock('../components/MarketChart', () => ({ default: () => null }));

import Hindsight from '../pages/Hindsight';

const bars = ['2025-01-15', '2026-10-01'].map((d) => ({ date: `${d}T00:00:00.000Z`, open: 200, high: 200, low: 200, close: 200 }));
api.get.mockImplementation(async (url) => {
  if (url === '/market') return { data: { date: '2026-11-29' } };
  if (url === '/stocks') return { data: [{ ticker: 'RELIANCE.NS', displayTicker: 'RELIANCE', price: 100 }] };
  return { data: { history: bars, price: 100 } };
});

async function replay(date) {
  fireEvent.change(document.querySelector('input[type="date"]'), { target: { value: date } });
  fireEvent.click(screen.getByRole('button', { name: 'Load historical view' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Calculate performance' }));
}

describe('Hindsight', () => {
  it('compares with the market date, annualises a loss only past a year, and clears on a new date', async () => {
    render(<Hindsight />);
    await screen.findByText(/by the market date, 29 Nov 2026/);

    await replay('2026-10-01');
    expect(screen.getByText('-50.00%')).toBeTruthy();
    expect(screen.queryByText('Annualized Return')).toBeNull();

    await replay('2025-01-15'); // 683 days: 0.5 ^ (365 / 683) - 1
    expect(screen.getByText('-31.0%')).toBeTruthy();

    fireEvent.change(document.querySelector('input[type="date"]'), { target: { value: '2025-02-01' } });
    expect(screen.queryByRole('button', { name: 'Calculate performance' })).toBeNull();
    expect(screen.queryByText('-31.0%')).toBeNull();
  });
});
