import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';

vi.mock('../api/client', () => ({ default: { get: vi.fn(), post: vi.fn() } }));
import apiClient from '../api/client';
import FirstSteps from '../components/FirstSteps';

const none = { playedRound: false, askedQuestion: false, placedTrade: false, dismissed: false };
const show = (steps, onDismissed = () => {}) => render(
  <MemoryRouter><FirstSteps steps={steps} onDismissed={onDismissed} /></MemoryRouter>,
);

beforeEach(() => vi.resetAllMocks());

describe('FirstSteps', () => {
  it('links each step to the place that does it', () => {
    show(none);
    expect(screen.getByRole('link', { name: 'Play a round' })).toHaveAttribute('href', '/app/replay');
    expect(screen.getByRole('link', { name: "Ask in the Beginner's Lounge" })).toHaveAttribute('href', '/app/tribe?room=beginners-lounge');
    expect(screen.getByRole('link', { name: 'Pick a share' })).toHaveAttribute('href', '/app/stocks');
  });

  it('marks a done step in words and drops its link', () => {
    show({ ...none, playedRound: true });
    expect(screen.getByText('Done')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Play a round' })).toBeNull();
  });

  it.each([
    ['nothing is loaded', undefined],
    ['loading failed', null],
    ['the answer is not the expected one', {}],
    ['it was dismissed', { ...none, dismissed: true }],
    ['all three are done', { playedRound: true, askedQuestion: true, placedTrade: true, dismissed: false }],
  ])('shows nothing when %s', (_, steps) => {
    const { container } = show(steps);
    expect(container).toBeEmptyDOMElement();
  });

  it('dismisses through the server, and says so when that fails', async () => {
    apiClient.post.mockRejectedValueOnce(new Error('down')).mockResolvedValueOnce({ data: { dismissed: true } });
    const onDismissed = vi.fn();
    const user = userEvent.setup();
    show(none, onDismissed);
    const button = screen.getByRole('button', { name: 'Hide these steps' });
    await user.click(button);
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(onDismissed).not.toHaveBeenCalled();
    await user.click(button);
    expect(apiClient.post).toHaveBeenLastCalledWith('/auth/first-steps/dismiss');
    expect(onDismissed).toHaveBeenCalled();
  });
});
