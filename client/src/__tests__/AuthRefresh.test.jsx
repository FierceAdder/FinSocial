import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, act, waitFor } from '@testing-library/react';

const api = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock('../api/client', () => ({ default: api }));
vi.mock('../hooks/socketState', () => ({ disconnectSocket: () => {} }));
vi.mock('../pages/Landing', () => ({ default: () => null }));

import App from '../App';
import useStore from '../store';

let reply;
beforeEach(() => {
  reply = undefined;
  api.get.mockImplementation((url) => (url === '/auth/me'
    ? new Promise((resolve) => { reply = () => resolve({ data: { id: 'a', isVerified: true } }); })
    : Promise.resolve({ data: { count: 0 } })));
  useStore.getState().setAuth({ id: 'a' }, 'first');
});

/** Loads the signed-in app, does `meanwhile`, then lets /auth/me answer. */
const load = async (meanwhile) => {
  render(<App />);
  await waitFor(() => expect(reply).toBeDefined()); // the API client loads on demand
  await act(async () => {
    meanwhile?.();
    reply();
  });
};

describe('reading the signed-in user again', () => {
  it('updates the stored user and keeps the token', async () => {
    await load();
    expect(useStore.getState()).toMatchObject({ user: { id: 'a', isVerified: true }, token: 'first' });
  });

  it('drops a reply that arrives after a logout', async () => {
    await load(() => useStore.getState().logout());
    expect(useStore.getState()).toMatchObject({ user: null, isAuthenticated: false });
    expect(localStorage.getItem('finsocial_user')).toBeNull();
  });

  it('drops a reply that arrives after another login', async () => {
    await load(() => useStore.getState().setAuth({ id: 'b' }, 'second'));
    expect(useStore.getState()).toMatchObject({ user: { id: 'b' }, token: 'second' });
    expect(useStore.getState().user.isVerified).toBeUndefined();
  });
});
