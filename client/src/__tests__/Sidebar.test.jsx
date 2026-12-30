import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

let user;
vi.mock('../store', () => ({ default: vi.fn(() => ({ user, unreadCount: 0 })) }));
vi.mock('../api/client', () => ({ default: { get: () => new Promise(() => {}) } }));
vi.mock('../hooks/useLogout', () => ({ useLogout: () => vi.fn() }));

import Sidebar from '../components/Sidebar';

const show = (extra) => {
  user = { id: 'u1', firstName: 'Asha', lastName: 'K', experienceLevel: 'advanced', ...extra };
  render(<MemoryRouter><Sidebar /></MemoryRouter>);
};

describe('Sidebar badge', () => {
  it('does not call an advanced but unverified user verified', () => {
    show({ isVerified: false });
    expect(screen.queryByText('Verified Trader')).toBeNull();
    expect(screen.queryByTitle('Verified Trader')).toBeNull();
    expect(screen.getByText('Advanced')).toBeTruthy();
  });

  it('shows the badge to a verified user', () => {
    show({ isVerified: true });
    expect(screen.getByText('Verified Trader')).toBeTruthy();
    expect(screen.getByTitle('Verified Trader')).toBeTruthy();
  });
});

it('links to Blind Replay straight after Home', () => {
  show({});
  expect(screen.getAllByRole('link')[1]).toHaveTextContent('Blind Replay');
  expect(screen.getAllByRole('link')[1].getAttribute('href')).toBe('/app/replay');
});
