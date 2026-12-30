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
  it('does not call an advanced user without the badge a mentor', () => {
    show({ isVerified: false });
    expect(screen.queryByText('Mentor')).toBeNull();
    expect(screen.getByText('Advanced')).toBeTruthy();
  });

  it('shows the badge to a mentor', () => {
    show({ isVerified: true });
    const badge = screen.getByRole('button', { name: 'Mentor' });
    const tip = document.getElementById(badge.getAttribute('popovertarget'));
    expect(tip.textContent).toMatch(/more than chance would usually explain.*Blind Replay calls/);
  });
});

it('links to Blind Replay straight after Home', () => {
  show({});
  expect(screen.getAllByRole('link')[1]).toHaveTextContent('Blind Replay');
  expect(screen.getAllByRole('link')[1].getAttribute('href')).toBe('/app/replay');
});
