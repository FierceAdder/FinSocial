import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn() }));
vi.mock('../api/client', () => ({ default: api }));

import Signals from '../pages/Signals';

const call = (extra) => ({
  id: 'c1', direction: 'BUY', reason: '<b>Results were strong</b> this quarter', barDate: '2026-11-27T00:00:00.000Z',
  entryPrice: 100, status: 'open', returnPct: null, correct: null, ticker: 'TCS.NS', displayTicker: 'TCS',
  stockName: 'Tata', author: 'asha', record: { right: 3, total: 7 }, backers: 2, backed: false, isOwn: false, ...extra,
});
const stocks = [
  { id: 's1', ticker: 'TCS.NS', displayTicker: 'TCS', name: 'Tata', price: 100, lastUpdated: '2026-11-27T00:00:00.000Z', latestSignal: { source: 'no_signal', reasoning: 'Not enough price history' } },
  {
    id: 's2', ticker: 'INFY.NS', displayTicker: 'INFY', name: 'Infosys', price: 50, lastUpdated: '2026-11-27T00:00:00.000Z',
    latestSignal: { source: 'model', verdict: 'UP', confidence: 41, expectedSwing: 3.1, usualSwing: 2.4, swingLevel: 'wild', asOf: '2026-11-27T00:00:00.000Z', modelVersion: 'v7', reasoning: 'Because of recent moves.' },
  },
];
let calls;

const show = (path = '/app/signals') => render(<MemoryRouter initialEntries={[path]}><Signals /></MemoryRouter>);

beforeEach(() => {
  Object.values(api).forEach((f) => f.mockReset());
  calls = { open: [call()], scored: [], consensus: [{ stockId: 's1', displayTicker: 'TCS', buy: 4, sell: 1 }] };
  api.get.mockImplementation((url) => Promise.resolve({ data: url === '/calls' ? calls : stocks }));
});

describe('Signals', () => {
  it('shows calls as plain text, the consensus, the record and what right means', async () => {
    const { container } = show();
    expect(await screen.findByText('<b>Results were strong</b> this quarter')).toBeInTheDocument();
    expect(container.textContent).toContain('TCS: 4 BUY, 1 SELL (5 people)');
    expect(container.textContent).toContain('3 of 7 calls were right');
    expect(container.textContent).toContain('do not count towards mentor status');
    expect(container.textContent).toContain('not investment advice');
  });

  it('turns backing on, and offers none on your own or a scored call', async () => {
    calls.open = [call(), call({ id: 'c2', isOwn: true })];
    calls.scored = [call({ id: 'c3', status: 'scored', returnPct: -2.5, correct: false })];
    api.put.mockResolvedValue({ data: {} });
    const { container } = show();
    const buttons = await screen.findAllByRole('button', { name: 'Back this call' });
    expect(buttons).toHaveLength(1);
    expect(container.textContent).toContain('Not right: the price fell 2.50% in 5 trading days.');
    expect(container.textContent).toContain('2 people backed this before the result');
    await userEvent.click(buttons[0]);
    expect(api.put).toHaveBeenCalledWith('/calls/c1/back');
  });

  it('keeps keyboard focus on the Back button when the list reorders', async () => {
    const user = userEvent.setup();
    const other = call({ id: 'c2', author: 'ravi', isOwn: true });
    calls.open = [other, call()];
    api.put.mockImplementation(() => {
      calls = { ...calls, open: [call({ backed: true, backers: 3 }), other] };
      return Promise.resolve({ data: {} });
    });
    show();
    const button = await screen.findByRole('button', { name: 'Back this call' });
    button.focus();
    await user.keyboard('{Enter}');
    const backed = await screen.findByRole('button', { name: /Backed/ });
    expect(backed).toHaveFocus();
    expect(backed).not.toHaveAttribute('aria-pressed');
  });

  it('opens the form for a stock from its link, checks the reason and posts it', async () => {
    const user = userEvent.setup();
    api.post.mockRejectedValueOnce({ response: { data: { error: 'You already have an open call on this stock.' } } });
    api.post.mockResolvedValue({ data: { id: 'c9' } });
    show('/app/signals?ticker=TCS.NS');
    expect(await screen.findByRole('combobox', { name: 'Stock' })).toHaveValue('s1');
    await user.click(screen.getByRole('radio', { name: 'SELL' }));
    await user.type(screen.getByRole('textbox'), '   too short   ');
    await user.click(screen.getByRole('button', { name: 'Post call' }));
    expect(screen.getByRole('alert')).toHaveTextContent('at least 20');
    expect(api.post).not.toHaveBeenCalled();
    await user.type(screen.getByRole('textbox'), 'but now long enough to post');
    await user.click(screen.getByRole('button', { name: 'Post call' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('already have an open call');
    await user.click(screen.getByRole('button', { name: 'Post call' }));
    expect(api.post).toHaveBeenLastCalledWith('/calls', expect.objectContaining({ stockId: 's1', direction: 'SELL' }));
    expect(screen.queryByRole('dialog', { hidden: true })).toBeNull();
  });

  it('keeps the model apart: no BUY or SELL, with source, reasoning and the reason for no signal', async () => {
    const { container } = show();
    await userEvent.click(screen.getByRole('button', { name: 'Model signals' }));
    expect(await screen.findByText('Not enough price history')).toBeInTheDocument();
    expect(container.textContent).toContain('Direction guess: Up, 41%');
    expect(container.textContent).toContain('version v7');
    expect(container.textContent).toContain('Because of recent moves.');
    expect(container.textContent).not.toMatch(/\bBUY\b|\bSELL\b/);
  });

  it('offers a retry when the calls fail to load, and says when there are none', async () => {
    api.get.mockImplementation((url) => (url === '/calls' ? Promise.reject(new Error('down')) : Promise.resolve({ data: stocks })));
    const { container } = show();
    const retry = await screen.findByRole('button', { name: 'Try again' });
    api.get.mockResolvedValue({ data: { open: [], scored: [], consensus: [] } });
    await userEvent.click(retry);
    expect(await screen.findByText('No open calls yet.')).toBeInTheDocument();
    expect(container.textContent).toContain('Post the first one');
  });
});
