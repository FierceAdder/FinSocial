import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const api = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock('../api/client', () => ({ default: api }));
vi.mock('../store', () => ({ default: (select) => select({ user: { id: 'me' } }) }));

import Leaderboard from '../components/Leaderboard';

const row = (userId, rank, extra) => ({
  userId, rank, calls: 120, hitRate: 0.58, baseline: 0.41,
  user: { id: userId, firstName: userId, lastName: 'K', ...extra },
});

/** `boards` maps a period to its rows, or to an Error. */
const show = (boards, myCalls = 0) => {
  api.get.mockImplementation(async (url) => {
    if (url === '/rounds/me') return { data: { n: myCalls } };
    const rows = boards[url.split('=')[1]] ?? [];
    if (rows instanceof Error) throw rows;
    return { data: rows };
  });
  render(<MemoryRouter><Leaderboard /></MemoryRouter>);
};

describe('Leaderboard', () => {
  beforeEach(() => { api.get.mockReset(); });

  it('says nobody is ranked and links to Blind Replay', async () => {
    show({});
    expect(await screen.findByText(/Nobody is ranked yet/)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Play Blind Replay' }).getAttribute('href')).toBe('/app/replay');
  });

  it('tells an unranked player how many calls they still need, per period', async () => {
    show({ weekly: [row('asha', 1)] }, 13);
    expect(await screen.findByText(/You need 7 more calls \(13 of 20 so far, all time\)\. This board counts only calls made in the last 7 days/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'All time' }));
    expect(await screen.findByText(/13 of 20 so far, all time\)\.$/)).toBeTruthy();
  });

  it('tells a player with enough calls when they appear, on an empty board', async () => {
    show({}, 20);
    expect(await screen.findByText('The board updates every hour. You appear at the next update if you made 20 calls in the last 7 days.')).toBeTruthy();
    expect(screen.getByText(/Nobody is ranked yet/)).toBeTruthy();
    expect(screen.queryByText(/top 10|more call/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'All time' }));
    expect(await screen.findByText('The board updates every hour. You appear at the next update.')).toBeTruthy();
  });

  it('mentions the size of a board only when it is full', async () => {
    show({ weekly: Array.from({ length: 10 }, (_, i) => row(`p${i}`, i + 1)) }, 45);
    expect(await screen.findByText(/It shows the top 10, and takes 20 calls made in the last 7 days/)).toBeTruthy();
  });

  it('shows rate, calls and baseline, marks your row and the mentor', async () => {
    show({ weekly: [row('asha', 1, { isVerified: true, verifiedReason: 'why' }), row('me', 2)] }, 120);
    expect((await screen.findAllByText('58% right')).length).toBe(2);
    expect(screen.getAllByText('120 calls · baseline 41%').length).toBe(2);
    expect(screen.getByText('You').closest('a').className).toContain('lb-you');
    expect(screen.getByText('Mentor')).toBeTruthy();
    expect(screen.getByText(/Mentor: beat the baseline by more than chance/)).toBeTruthy();
    expect(screen.queryByText(/not ranked|not on this board/)).toBeNull();
  });

  it('keeps errors to their period and retries', async () => {
    const boards = { weekly: new Error('down'), monthly: [row('asha', 1)] };
    show(boards);
    expect(await screen.findByRole('alert')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '30 days' }));
    expect(await screen.findByText('58% right')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '7 days' }));
    boards.weekly = [row('bala', 1)];
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('bala K')).toBeTruthy();
  });
});
