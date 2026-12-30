import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import Landing from '../pages/Landing';
import useStore from '../store';
import rounds from '../data/demoRounds.json';
import { wakeApi } from '../api/client';

vi.mock('../api/client', () => ({ wakeApi: vi.fn() }));

const show = () => render(<MemoryRouter><Landing /></MemoryRouter>);
const call = () => fireEvent.click(screen.getByRole('button', { name: /^Up/ }));

describe('demo rounds', () => {
  it('has six rounds with all three outcomes, matching the contract', () => {
    expect(rounds).toHaveLength(6);
    expect(new Set(rounds.map((r) => r.answer.outcome))).toEqual(new Set(['UP', 'FLAT', 'DOWN']));
    rounds.forEach((r) => {
      expect(r.bars).toHaveLength(90);
      expect(r.bars[89].c).toBe(100);
      expect(r.answer.outcomeBars).toHaveLength(5);
      // The result sentence and the drawn candles must tell the same story.
      expect(r.answer.outcomeBars[4].c - 100).toBeCloseTo(r.answer.returnPct, 1);
    });
  });
});

describe('Landing', () => {
  beforeEach(() => useStore.setState({ isAuthenticated: false }));

  it('wakes the API, hides the name until the call, and never claims a crowd', async () => {
    const { container } = show();
    await vi.waitFor(() => expect(wakeApi).toHaveBeenCalled());
    expect(container.textContent).not.toContain(rounds[0].answer.name);
    call();
    expect(screen.getAllByText(rounds[0].answer.name).length).toBeGreaterThan(0);
    expect(screen.queryByText(/players said|played this chart/)).toBeNull();
  });

  it('plays all six rounds and ends at sign-up', () => {
    show();
    rounds.forEach((_, i) => {
      expect(screen.getByText(`Practice chart ${i + 1} of 6`)).toBeTruthy();
      call();
      if (i < rounds.length - 1) fireEvent.click(screen.getByRole('button', { name: 'Next chart' }));
    });
    expect(screen.queryByRole('button', { name: 'Next chart' })).toBeNull();
    const done = screen.getByText('That was the last of the 6 practice charts.').parentElement;
    expect(done.querySelector('a').getAttribute('href')).toBe('/auth?tab=register');
  });

  it('gives a signed-in visitor a way into the app instead of sign-up', () => {
    useStore.setState({ isAuthenticated: true });
    show();
    expect(screen.queryByRole('link', { name: /sign|create/i })).toBeNull();
    expect(screen.getAllByRole('link', { name: 'Open the app' })[0].getAttribute('href')).toBe('/app');
  });
});
