import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import ReplayRound from '../components/ReplayRound';
import ReplayChart from '../components/ReplayChart';
import ReplayRecord from '../components/ReplayRecord';

const bar = (i, o, c) => ({ i, o, h: Math.max(o, c) + 1, l: Math.min(o, c) - 1, c, v: 1 });
const bars = Array.from({ length: 90 }, (_, i) => bar(i, i % 2 ? 101 : 99, 100));
const outcomeBars = Array.from({ length: 5 }, (_, k) => bar(90 + k, 100 + k, 101 + k));
const round = { id: 'r1', horizon: 5, bars };
const reveal = {
  ticker: 'INFY.NS', name: 'Infosys', sector: 'IT', cutDate: '2024-03-12', outcomeBars,
  returnPct: 5, outcome: 'UP', direction: 'UP', correct: true,
  crowd: { n: 8, up: 4, flat: 2, down: 2 }, model: { direction: 'DOWN', correct: false },
};
const setup = (props) => {
  const onCall = vi.fn();
  const view = render(<ReplayRound round={round} onCall={onCall} {...props} />);
  return { onCall, ...view };
};
const press = (key, target = window, extra) => fireEvent.keyDown(target, { key, ...extra });

describe('ReplayChart', () => {
  it('describes the trend and keeps the outcome hidden until revealed', () => {
    const { container, rerender } = render(<ReplayChart bars={bars} outcomeBars={outcomeBars} revealed={false} />);
    expect(screen.getByRole('img').getAttribute('aria-label')).toMatch(/90 trading days/);
    expect(container.querySelectorAll('.replay-candle')).toHaveLength(90);
    rerender(<ReplayChart bars={bars} outcomeBars={outcomeBars} revealed />);
    expect(container.querySelectorAll('.replay-outcome')).toHaveLength(5);
    expect(screen.getByRole('img').getAttribute('aria-label')).toMatch(/next 5 days it rose 5.0%/);
  });
});

describe('ReplayRound', () => {
  it('sends the direction with a trimmed reason, or null', () => {
    const { onCall } = setup();
    fireEvent.click(screen.getByRole('button', { name: /^Flat/ }));
    expect(onCall).toHaveBeenLastCalledWith({ direction: 'FLAT', reason: null });
    fireEvent.change(screen.getByRole('textbox'), { target: { value: '  climbing  ' } });
    fireEvent.click(screen.getByRole('button', { name: /^Down/ }));
    expect(onCall).toHaveBeenLastCalledWith({ direction: 'DOWN', reason: 'climbing' });
  });

  it('takes keys 1, 2, 3 but not while typing or with a modifier', () => {
    const { onCall } = setup();
    press('1', screen.getByRole('textbox'));
    press('1', window, { ctrlKey: true });
    press('1', window, { metaKey: true });
    expect(onCall).not.toHaveBeenCalled();
    ['1', '2', '3'].forEach((k) => press(k));
    expect(onCall.mock.calls.map(([c]) => c.direction)).toEqual(['UP', 'FLAT', 'DOWN']);
  });

  it('ignores keys and clicks while busy and after the reveal', () => {
    const { onCall, rerender } = setup({ busy: true });
    press('1');
    fireEvent.click(screen.getByRole('button', { name: /^Up/ }));
    rerender(<ReplayRound round={round} onCall={onCall} reveal={reveal} />);
    press('1');
    expect(onCall).not.toHaveBeenCalled();
  });

  it('keeps the choice after an error and retries it', () => {
    const { onCall, rerender } = setup();
    fireEvent.click(screen.getByRole('button', { name: /^Down/ }));
    rerender(<ReplayRound round={round} onCall={onCall} error="Could not send your call." />);
    expect(screen.getByRole('button', { name: /^Down/ }).getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: 'Try Down again' }));
    expect(onCall).toHaveBeenCalledTimes(2);
    expect(onCall).toHaveBeenLastCalledWith({ direction: 'DOWN', reason: null });
  });

  it('reveals with focus on the result, Next chart next, and the reason as plain text', async () => {
    const onNext = vi.fn();
    const { onCall, rerender, container } = setup();
    fireEvent.change(screen.getByRole('textbox'), { target: { value: '<img src=x>' } });
    fireEvent.click(screen.getByRole('button', { name: /^Up/ }));
    rerender(<ReplayRound round={round} onCall={onCall} reveal={reveal} onNext={onNext} />);
    const heading = screen.getByRole('heading', { name: 'You called it: the price rose 5.0%' });
    expect(document.activeElement).toBe(heading);
    expect(screen.getByRole('status').textContent).toMatch(/You called it/);
    expect(screen.getByText('<img src=x>')).toBeTruthy();
    expect(container.querySelector('img')).toBeNull();
    expect(screen.getByText(/12 March 2024/)).toBeTruthy();
    expect(screen.getByText('What 8 players said')).toBeTruthy();
    expect(screen.getByText(/computer model guessed Down. It was wrong/)).toBeTruthy();
    await userEvent.tab();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Next chart' }));
  });

  it('is kind about a miss, counts a small crowd, and hides null crowd and model', () => {
    const miss = { ...reveal, direction: 'DOWN', correct: false, crowd: { n: 3, up: 1, flat: 1, down: 1 }, model: null };
    const { rerender } = setup({ reveal: miss });
    expect(screen.getByRole('heading', { name: /Not this one/ })).toBeTruthy();
    expect(screen.getByText(/3 people have played this chart/)).toBeTruthy();
    expect(screen.queryByText(/computer model/)).toBeNull();
    rerender(<ReplayRound round={round} onCall={() => {}} reveal={{ ...miss, crowd: null }} />);
    expect(screen.queryByText(/played/)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Next chart' })).toBeNull();
  });

  it('shows two decimals where one would read 1.5', () => {
    setup({ reveal: { ...reveal, returnPct: 1.53 } });
    expect(screen.getByRole('heading', { name: /rose 1\.53%/ })).toBeTruthy();
  });

  it('does not call onNext while busy', () => {
    const onNext = vi.fn();
    const { onCall, rerender } = setup({ reveal, onNext, busy: true });
    fireEvent.click(screen.getByRole('button', { name: 'Next chart' }));
    expect(onNext).not.toHaveBeenCalled();
    rerender(<ReplayRound round={round} onCall={onCall} reveal={reveal} onNext={onNext} />);
    fireEvent.click(screen.getByRole('button', { name: 'Next chart' }));
    expect(onNext).toHaveBeenCalledTimes(1);
  });

  it('focuses the question when a round replaces another, not on first mount', () => {
    const { onCall, rerender } = setup();
    expect(document.activeElement).toBe(document.body);
    rerender(<ReplayRound round={{ ...round, id: 'r2' }} onCall={onCall} />);
    expect(document.activeElement).toBe(screen.getByRole('heading', { level: 2 }));
  });

  it('takes keys only while on screen', () => {
    let notify;
    vi.stubGlobal('IntersectionObserver', class {
      constructor(cb) { notify = cb; }
      observe() {}
      disconnect() {}
    });
    const { onCall } = setup();
    notify([{ isIntersecting: false }]);
    press('1');
    expect(onCall).not.toHaveBeenCalled();
    notify([{ isIntersecting: true }]);
    press('1');
    expect(onCall).toHaveBeenCalledTimes(1);
    vi.unstubAllGlobals();
  });

  it('ignores the second click of a double-click', () => {
    const { onCall } = setup();
    fireEvent.click(screen.getByRole('button', { name: /^Up/ }), { detail: 2 });
    expect(onCall).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: /^Up/ }), { detail: 1 });
    expect(onCall).toHaveBeenCalledTimes(1);
  });

  it('holds back pointer clicks, not the keyboard, just after a new round appears', () => {
    vi.useFakeTimers();
    const { onCall, rerender } = setup();
    rerender(<ReplayRound round={{ ...round, id: 'r2' }} onCall={onCall} />);
    const up = () => screen.getByRole('button', { name: /^Up/ });
    fireEvent.click(up(), { detail: 1 });
    expect(onCall).not.toHaveBeenCalled();
    press('2');
    fireEvent.click(up(), { detail: 0 }); // Enter or Space on the button
    expect(onCall).toHaveBeenCalledTimes(2);
    vi.advanceTimersByTime(500);
    fireEvent.click(up(), { detail: 1 });
    expect(onCall).toHaveBeenCalledTimes(3);
    vi.useRealTimers();
  });

  it('stops saying the name is hidden once revealed', () => {
    setup({ reveal });
    expect(screen.queryByText(/dates hidden/)).toBeNull();
  });

  it('ignores a double tap on "Next chart" just after the reveal, but not the keyboard', () => {
    vi.useFakeTimers();
    const onNext = vi.fn();
    const { onCall, rerender } = setup();
    rerender(<ReplayRound round={round} onCall={onCall} reveal={reveal} onNext={onNext} />);
    const next = screen.getByRole('button', { name: 'Next chart' });
    fireEvent.click(next, { detail: 1 });
    vi.advanceTimersByTime(450);
    fireEvent.click(next, { detail: 1 });
    expect(onNext).not.toHaveBeenCalled();
    fireEvent.click(next, { detail: 0 });
    expect(onNext).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(100);
    fireEvent.click(next, { detail: 2 });
    fireEvent.click(next, { detail: 1 });
    expect(onNext).toHaveBeenCalledTimes(2);
    vi.useRealTimers();
  });

  it('turns the 1, 2, 3 shortcuts and their hint off', () => {
    const { onCall } = setup({ shortcuts: false });
    press('1');
    expect(onCall).not.toHaveBeenCalled();
    expect(screen.queryByText(/press 1, 2 or 3/)).toBeNull();
    const up = screen.getByRole('button', { name: /^Up/ });
    expect(up.getAttribute('aria-keyshortcuts')).toBeNull();
    fireEvent.click(up);
    expect(onCall).toHaveBeenCalledTimes(1);
  });

  it('starts clean on the next round', () => {
    const { onCall, rerender } = setup();
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'old' } });
    rerender(<ReplayRound round={{ ...round, id: 'r2' }} onCall={onCall} />);
    expect(screen.getByRole('textbox').value).toBe('');
  });
});

describe('ReplayRecord', () => {
  it('counts down below 20 calls', () => {
    render(<ReplayRecord record={{ n: 19, correct: 8, hitRate: null, baseline: null, low: null, high: null }} />);
    expect(screen.getByText(/1 more call until your score shows/)).toBeTruthy();
    expect(screen.queryByText(/%/)).toBeNull();
  });

  it('shows rate, interval and baseline together from 20', () => {
    render(<ReplayRecord record={{ n: 40, correct: 18, hitRate: 0.45, baseline: 0.4, low: 0.31, high: 0.6 }} />);
    expect(screen.getByText('Right 18 of 40 times (45%).')).toBeTruthy();
    expect(screen.getByText(/between 31% and 60%/)).toBeTruthy();
    expect(screen.getByText(/would have scored 40%/)).toBeTruthy();
  });
});
