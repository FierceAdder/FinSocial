import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
vi.mock('../api/client', () => ({ default: api }));
const state = vi.hoisted(() => ({ user: { id: 'u1' } }));
vi.mock('../store', () => ({ default: Object.assign((select) => select(state), { getState: () => state }) }));
vi.mock('../hooks/useSocket', () => ({ useSocket: () => null }));
vi.mock('../components/MarketChart', () => ({ default: () => null }));
vi.mock('../components/Leaderboard', () => ({ default: () => null }));
vi.mock('../components/NewsFeed', () => ({ default: () => null }));

import Home from '../pages/Home';
import { clearAppCache } from '../utils/appCache';

const never = new Promise(() => {});
let steps;
const answers = (url) => {
  if (url === '/auth/first-steps') return steps;
  if (url === '/portfolio') return Promise.resolve({ data: { balance: 1000000, totalPnl: 0, holdings: [] } });
  // One article, so the dashboard has something to cache, as it does in use.
  if (url === '/feed/news') return Promise.resolve({ data: [{ id: 'n1' }] });
  return Promise.resolve({ data: [] });
};
const visit = () => render(<MemoryRouter><Home /></MemoryRouter>);
const card = () => screen.queryByRole('heading', { name: 'Your first steps' });

beforeEach(() => {
  clearAppCache();
  api.get.mockReset().mockImplementation(answers);
});

describe('Home while /auth/first-steps is slow', () => {
  it('shows the dashboard after a short wait, and a late answer adds no card', async () => {
    let answer;
    steps = new Promise((resolve) => { answer = resolve; });
    visit();
    await act(() => new Promise((resolve) => setTimeout(resolve, 500)));
    expect(screen.queryByText('Virtual Balance')).toBeNull();
    expect(await screen.findByText('Virtual Balance', {}, { timeout: 3000 })).toBeInTheDocument();
    await act(async () => answer({ data: { playedRound: false, askedQuestion: false, placedTrade: false, dismissed: false } }));
    expect(card()).toBeNull();
  });

  it('shows a return visit at once, with the last answer', async () => {
    steps = Promise.resolve({ data: { playedRound: true, askedQuestion: false, placedTrade: false, dismissed: false } });
    const first = visit();
    await screen.findByRole('heading', { name: 'Your first steps' });
    first.unmount();
    steps = never;
    visit();
    expect(screen.getByText('Virtual Balance')).toBeInTheDocument();
    expect(card()).toBeInTheDocument();
  });
});
