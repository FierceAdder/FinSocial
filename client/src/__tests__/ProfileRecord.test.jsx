import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';

const api = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock('../api/client', () => ({ default: api }));
vi.mock('../store', () => ({ default: (select) => select({ user: { id: 'me' }, setUser: () => {} }) }));

import Profile from '../pages/Profile';

const show = (replay) => {
  api.get.mockImplementation(async (url) => (url.endsWith('/stats')
    ? { data: { snapshot: { returnsPct: 1, tradeCount: 0, replay }, isFollowing: false } }
    : { data: { id: 'x', firstName: 'Asha', lastName: 'K', username: 'a', createdAt: '2026-12-01' } }));
  render(
    <MemoryRouter initialEntries={['/p/x']}>
      <Routes><Route path="/p/:userId" element={<Profile />} /></Routes>
    </MemoryRouter>,
  );
};

describe('Profile Blind Replay record', () => {
  it('shows only the count below 20 calls', async () => {
    show({ n: 7 });
    expect(await screen.findByText('This player has made 7 calls. The score shows after 13 more.')).toBeTruthy();
  });

  it('shows rate, calls and baseline apart from the practice return', async () => {
    show({ n: 40, correct: 20, hitRate: 0.5, baseline: 0.4 });
    expect(await screen.findByText('50%')).toBeTruthy();
    expect(screen.getByText('20 of 40 calls')).toBeTruthy();
    expect(screen.getByText('40%')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Practice trading' })).toBeTruthy();
  });
});
