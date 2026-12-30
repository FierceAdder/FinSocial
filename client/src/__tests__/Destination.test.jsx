// The real store and router: signing in re-renders Auth, which must not override where the form sends them.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { BrowserRouter, Routes, Route, useLocation } from 'react-router-dom';

vi.mock('../api/client', () => ({
  default: { post: vi.fn().mockResolvedValue({ data: { token: 't', user: { id: 'u1' } } }) },
}));
import useStore from '../store';
import Auth from '../pages/Auth';

const Where = () => <p>at {useLocation().pathname}</p>;
const visit = (url) => {
  window.history.pushState({}, '', url);
  render(
    <BrowserRouter>
      <Routes>
        <Route path="/auth" element={<Auth />} />
        <Route path="*" element={<Where />} />
      </Routes>
    </BrowserRouter>,
  );
};
const submit = () => fireEvent.submit(document.querySelector('.auth-form'));

beforeEach(() => useStore.getState().logout());

describe('where signing in leads', () => {
  it('sends a new sign-up to Blind Replay', async () => {
    visit('/auth?tab=register');
    submit();
    expect(await screen.findByText('at /app/replay')).toBeInTheDocument();
  });

  it('sends a login to the dashboard', async () => {
    visit('/auth');
    submit();
    expect(await screen.findByText('at /app')).toBeInTheDocument();
  });

  it('does not treat an already signed-in visitor as a new sign-up', () => {
    useStore.getState().setAuth({ id: 'u1' }, 't');
    visit('/auth?tab=register');
    expect(screen.getByText('at /app')).toBeInTheDocument();
  });
});
