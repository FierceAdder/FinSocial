import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { lazy, Suspense } from 'react';
import LoadBoundary from '../components/LoadBoundary';
import apiClient, { wakeApi } from '../api/client';
import useStore from '../store';

const notice = () => document.querySelector('.wake-notice').textContent;
// An adapter whose answers the test releases by hand.
function heldAdapter() {
  const pending = [];
  apiClient.defaults.adapter = (config) => new Promise((resolve, reject) => {
    pending.push({
      url: config.url,
      ok: () => resolve({ data: {}, status: 200, statusText: 'OK', headers: {}, config }),
      fail: () => reject(Object.assign(new Error('down'), { config })),
    });
  });
  return pending;
}

describe('waking notice', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => { vi.useRealTimers(); useStore.setState({ token: null }); });

  it('covers only slow signed-in or login requests, and clears on an answer', async () => {
    const pending = heldAdapter();
    wakeApi();
    apiClient.get('/stocks').catch(() => {});
    await vi.advanceTimersByTimeAsync(5000);
    expect(notice()).toBe('');
    expect(pending.map((p) => p.url)).toEqual(['/health', '/stocks']);

    const failed = apiClient.post('/auth/login').catch(() => {});
    await vi.advanceTimersByTimeAsync(3999);
    expect(notice()).toBe('');
    await vi.advanceTimersByTimeAsync(1);
    expect(notice()).toMatch(/waking up/);
    pending[2].fail();
    await failed;
    expect(notice()).toBe('');

    useStore.setState({ token: 't' });
    const answered = apiClient.get('/portfolio');
    await vi.advanceTimersByTimeAsync(4000);
    expect(notice()).toMatch(/waking up/);
    pending[3].ok();
    await answered;
    expect(notice()).toBe('');

    // The server just answered, so a slow request now is not a sleeping server.
    apiClient.get('/portfolio').catch(() => {});
    await vi.advanceTimersByTimeAsync(5000);
    expect(notice()).toBe('');
  });
});

describe('waking notice with several requests', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => { vi.useRealTimers(); useStore.setState({ token: null }); });

  it('stays while another slow request is still waiting', async () => {
    vi.setSystemTime(Date.now() + 60 * 60 * 1000); // long after any earlier answer
    useStore.setState({ token: 't' });
    const pending = heldAdapter();
    const first = apiClient.get('/portfolio').catch(() => {});
    const second = apiClient.get('/watchlist').catch(() => {});
    await vi.advanceTimersByTimeAsync(4000);
    pending[0].fail();
    await first;
    expect(notice()).toMatch(/waking up/);
    pending[1].fail();
    await second;
    expect(notice()).toBe('');
  });
});

describe('LoadBoundary', () => {
  it('offers a reload when a page chunk fails to load', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const reload = vi.fn();
    vi.stubGlobal('location', { ...window.location, reload });
    const Gone = lazy(() => Promise.reject(new TypeError('Failed to fetch dynamically imported module')));
    render(<LoadBoundary><Suspense fallback="Loading"><Gone /></Suspense></LoadBoundary>);
    expect(await screen.findByText(/just been updated/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Reload' }));
    expect(reload).toHaveBeenCalled();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('words other errors plainly and recovers on a new route', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const Broken = () => { throw new Error('boom'); };
    const view = render(<LoadBoundary resetKey="/a"><Broken /></LoadBoundary>);
    expect(screen.getByRole('alert').textContent).toContain('Something went wrong on this page.');
    view.rerender(<LoadBoundary resetKey="/b"><p>Next page</p></LoadBoundary>);
    expect(screen.getByText('Next page')).toBeTruthy();
    vi.restoreAllMocks();
  });
});
