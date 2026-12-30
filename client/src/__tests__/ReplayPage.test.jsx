import { StrictMode } from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
vi.mock('../api/client', () => ({ default: api }));

import Replay from '../pages/Replay';

const bar = (i) => ({ i, o: 100, h: 101, l: 99, c: 100, v: 1 });
const round = (id) => ({ id, horizon: 5, bars: Array.from({ length: 90 }, (_, i) => bar(i)) });
const answer = (name, extra) => ({
  ticker: 'INFY.NS', name, sector: 'IT', cutDate: '2024-03-12', outcomeBars: [90, 91, 92, 93, 94].map(bar),
  returnPct: 5, outcome: 'UP', direction: 'UP', correct: true, crowd: null, model: null, ...extra,
});
const record = (n) => ({ n, correct: 0, hitRate: null, baseline: null, low: null, high: null });
const fail = (status) => Object.assign(new Error('x'), status ? { response: { status } } : {});
const later = () => {
  let resolve; let reject;
  const promise = new Promise((a, b) => { resolve = a; reject = b; });
  return { promise, resolve, reject };
};

// Each URL answers from its queue; the last entry repeats.
let queue;
const reply = (url) => {
  const list = queue[url];
  const item = list.length > 1 ? list.shift() : list[0];
  if (item instanceof Error) return Promise.reject(item);
  return item?.then ? item : Promise.resolve({ data: item });
};
const asked = (url) => api.get.mock.calls.filter(([u]) => u === url).length;
const up = () => fireEvent.click(screen.getByRole('button', { name: /^Up/ }));
const next = () => fireEvent.click(screen.getByRole('button', { name: 'Next chart' }));

beforeEach(() => {
  queue = { '/rounds/next': [round('r1'), round('r2')], '/rounds/me': [record(0)], '/rounds/r1/call': [answer('Infosys')] };
  api.get.mockReset().mockImplementation(reply);
  api.post.mockReset().mockImplementation(reply);
});

describe('Replay page', () => {
  it('loads, calls, reveals, refreshes the record and moves to the next chart', async () => {
    queue['/rounds/me'] = [record(0), record(1)];
    render(<Replay />);
    await screen.findByRole('button', { name: /^Up/ });
    expect(screen.getByText(/No calls yet/)).toBeTruthy();
    up();
    const heading = await screen.findByRole('heading', { name: /You called it/ });
    expect(api.post).toHaveBeenCalledWith('/rounds/r1/call', { direction: 'UP', reason: null });
    expect(document.activeElement).toBe(heading);
    expect(await screen.findByText(/19 more calls/)).toBeTruthy();
    expect(screen.getByText(/at least 31 days old/)).toBeTruthy();

    const second = later();
    queue['/rounds/next'] = [second.promise];
    next();
    expect(screen.getByRole('button', { name: 'Next chart' }).getAttribute('aria-disabled')).toBe('true');
    expect(screen.getByText('Infosys')).toBeTruthy();
    next();
    expect(asked('/rounds/next')).toBe(2);
    await act(async () => second.resolve({ data: round('r2') }));
    expect(screen.queryByText('Infosys')).toBeNull();
    expect(screen.getByRole('button', { name: /^Up/ }).getAttribute('aria-disabled')).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole('heading', { level: 2 }));
  });

  it('keeps the choice and reason after a failed call and retries them', async () => {
    queue['/rounds/r1/call'] = [fail(429), answer('Infosys')];
    render(<Replay />);
    fireEvent.change(await screen.findByRole('textbox'), { target: { value: 'climbing' } });
    up();
    expect(await screen.findByText(/Wait a moment/)).toBeTruthy();
    expect(screen.getByRole('textbox').value).toBe('climbing');
    expect(screen.getByRole('button', { name: /^Up/ }).getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: 'Try Up again' }));
    await screen.findByText('Infosys');
    expect(api.post).toHaveBeenLastCalledWith('/rounds/r1/call', { direction: 'UP', reason: 'climbing' });
  });

  it('shows the saved call and its reason on a 409, fetching again without posting again', async () => {
    queue['/rounds/r1/call'] = [fail(409)];
    const saved = { ...round('r1'), reveal: answer('Infosys', { direction: 'DOWN', correct: false }), reason: 'it looked tired' };
    const second = later();
    queue['/rounds/r1'] = [fail(), second.promise];
    render(<Replay />);
    fireEvent.change(await screen.findByRole('textbox'), { target: { value: 'typed here' } });
    up();
    expect(await screen.findByText('Your call was saved, but the answer could not be loaded.')).toBeTruthy();
    up();
    const retry = screen.getByRole('button', { name: 'Load the answer' });
    expect(screen.getByRole('textbox').readOnly).toBe(true);
    expect(document.querySelector('.replay-calls.is-locked')).not.toBeNull();
    retry.focus();
    fireEvent.click(retry);
    fireEvent.click(retry);
    expect(document.querySelector('.replay-calls.is-locked')).toBeNull();
    expect(document.activeElement).toBe(retry);
    expect(asked('/rounds/r1')).toBe(2);
    expect(api.post).toHaveBeenCalledTimes(1);
    await act(async () => second.resolve({ data: saved }));
    expect(screen.getByText(/^You said Down; the answer was Up/)).toBeTruthy();
    expect(screen.getByText('it looked tired')).toBeTruthy();
    expect(screen.queryByText('typed here')).toBeNull();
    const note = /You just pressed Up, but this chart already had your call saved as Down/;
    expect(screen.getByRole('status').textContent).toMatch(note);
    expect(document.querySelector('.replay-result').textContent).toMatch(note);
  });

  it('sends one POST for a double click, on a call and on its retry, keeping focus', async () => {
    const first = later();
    const second = later();
    queue['/rounds/r1/call'] = [first.promise, second.promise];
    render(<Replay />);
    await screen.findByRole('button', { name: /^Up/ });
    up();
    up();
    expect(api.post).toHaveBeenCalledTimes(1);
    await act(async () => first.reject(fail()));
    const retry = screen.getByRole('button', { name: 'Try Up again' });
    retry.focus();
    fireEvent.click(retry);
    fireEvent.click(retry);
    expect(api.post).toHaveBeenCalledTimes(2);
    expect(screen.getAllByText(/Sending your call/)).toHaveLength(1);
    expect(document.activeElement).toBe(retry);
    expect(retry.getAttribute('aria-disabled')).toBe('true');
    await act(async () => second.resolve({ data: answer('Infosys') }));
    expect(screen.getByText('Infosys')).toBeTruthy();
  });

  it('keeps the last answer readable when the next chart fails, then retries', async () => {
    const second = later();
    queue['/rounds/next'] = [round('r1'), fail(), second.promise];
    render(<Replay />);
    await screen.findByRole('button', { name: /^Up/ });
    up();
    await screen.findByText('Infosys');
    next();
    expect(await screen.findByText(/Could not load a chart/)).toBeTruthy();
    expect(screen.getByText('Infosys')).toBeTruthy();
    const retry = screen.getByRole('button', { name: 'Try again' });
    retry.focus();
    fireEvent.click(retry);
    expect(retry.textContent).toBe('Trying again…');
    expect(document.activeElement).toBe(retry);
    await act(async () => second.resolve({ data: round('r2') }));
    expect(document.activeElement).toBe(screen.getByRole('heading', { level: 2 }));
    expect(screen.queryByText(/Could not load/)).toBeNull();
    expect(screen.queryByText('Infosys')).toBeNull();
  });

  it('ignores a late reply for an earlier round request', async () => {
    const first = later();
    queue['/rounds/next'] = [first.promise, round('r2')];
    queue['/rounds/r2/call'] = [answer('Wipro')];
    render(<StrictMode><Replay /></StrictMode>);
    await screen.findByRole('button', { name: /^Up/ });
    await act(async () => first.resolve({ data: round('r1') }));
    up();
    await screen.findByText('Wipro');
  });

  it('does nothing with a reply that arrives after leaving the page', async () => {
    const sent = later();
    queue['/rounds/r1/call'] = [sent.promise];
    const view = render(<Replay />);
    await screen.findByRole('button', { name: /^Up/ });
    up();
    view.unmount();
    await act(async () => sent.reject(fail(409)));
    expect(asked('/rounds/r1')).toBe(0);
    expect(asked('/rounds/me')).toBe(1);
  });

  it('keeps the old record beside the error when a refresh fails', async () => {
    queue['/rounds/me'] = [record(3), fail()];
    render(<Replay />);
    await screen.findByText(/You have made 3 calls/);
    up();
    expect(await screen.findByText('Your record could not be loaded.')).toBeTruthy();
    expect(screen.getByText(/You have made 3 calls/)).toBeTruthy();
  });

  it('plays on when the record fails', async () => {
    queue['/rounds/me'] = [fail()];
    render(<Replay />);
    expect(await screen.findByText('Your record could not be loaded.')).toBeTruthy();
    up();
    await screen.findByText('Infosys');
  });

  it('shows an empty state with retry on a 503', async () => {
    const second = later();
    queue['/rounds/next'] = [fail(503), second.promise];
    render(<Replay />);
    expect(await screen.findByText(/no practice chart to play/)).toBeTruthy();
    const retry = screen.getByRole('button', { name: 'Try again' });
    retry.focus();
    fireEvent.click(retry);
    fireEvent.click(retry);
    expect(retry.textContent).toBe('Trying again…');
    expect(document.activeElement).toBe(retry);
    expect(asked('/rounds/next')).toBe(2);
    await act(async () => second.resolve({ data: round('r1') }));
    expect(document.activeElement).toBe(screen.getByRole('heading', { level: 2 }));
  });
});
