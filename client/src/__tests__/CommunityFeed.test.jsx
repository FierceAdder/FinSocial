import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, act } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn() }));
vi.mock('../api/client', () => ({ default: api }));
const sockets = vi.hoisted(() => ({}));
vi.mock('../hooks/useSocket', () => ({ useSocket: (handlers) => Object.assign(sockets, handlers) }));

import CommunityFeed from '../components/CommunityFeed';

const post = (extra) => ({
  id: 'e1', actor: { label: 'Trader #A1B2C3', initials: 'T' }, isOwn: false, createdAt: '2026-12-30T10:00:00.000Z',
  payload: { side: 'SELL', quantity: 250, ticker: 'TCS', price: 999, reason: 'Too hot' },
  reactions: { agree: 2, curious: 0, cautious: 0 }, myReaction: null, commentCount: 1, following: false, ...extra,
});
const comment = (id, body, isOwn) => ({
  id, body, isOwn, createdAt: '2026-12-30T11:00:00.000Z', actor: { label: isOwn ? 'You' : 'Trader #FFFFFF' },
});
const button = (name) => screen.getByRole('button', { name });

let feed;
beforeEach(() => {
  vi.resetAllMocks();
  feed = [post()];
  api.get.mockImplementation(async (url, config) => {
    if (url === '/feed') return { data: config?.params?.following ? [] : feed };
    if (url === '/feed/e1/comments') return { data: { comments: [comment('c1', 'Why?', false)], next: null } };
    if (url === '/stocks/TCS.NS') return { data: { id: 's1', displayTicker: 'TCS', price: 100, lastUpdated: '2026-11-27T00:00:00.000Z' } };
    return { data: { balance: 100000, holdings: [{ stockId: 's1', qty: 5 }] } };
  });
});

const open = async () => {
  const user = userEvent.setup();
  render(<CommunityFeed />);
  await screen.findByText('Trader #A1B2C3');
  return user;
};

describe('CommunityFeed', () => {
  it('reacts, changes nothing else, and takes the reaction back', async () => {
    api.put.mockResolvedValue({ data: { reactions: { agree: 3, curious: 0, cautious: 0 }, myReaction: 'agree' } });
    api.delete.mockResolvedValue({ data: { reactions: { agree: 2, curious: 0, cautious: 0 }, myReaction: null } });
    const user = await open();
    await user.click(button('I agree2'));
    expect(api.put).toHaveBeenCalledWith('/feed/e1/reaction', { type: 'agree' });
    expect(button('I agree3')).toHaveAttribute('aria-pressed', 'true');
    await user.click(button('I agree3'));
    expect(api.delete).toHaveBeenCalledWith('/feed/e1/reaction');
    expect(button('I agree2')).toHaveAttribute('aria-pressed', 'false');
    expect(button('Looks risky')).toBeInTheDocument();
  });

  it('reads, posts and deletes comments, offering delete only on your own', async () => {
    api.post.mockResolvedValue({ data: comment('c2', 'Good call', true) });
    api.delete.mockResolvedValue({ data: { ok: true } });
    const user = await open();
    await user.click(button('Comments1'));
    expect(await screen.findByText('Why?')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Delete your comment/ })).toBeNull();

    await user.type(screen.getByLabelText('Your comment'), 'Good call');
    await user.click(button('Post'));
    expect(api.post).toHaveBeenCalledWith('/feed/e1/comments', { body: 'Good call' });
    expect(screen.getByText('Good call')).toBeInTheDocument();
    expect(button('Comments2')).toHaveAttribute('aria-expanded', 'true');

    await user.click(button('Delete your comment: Good call'));
    expect(api.delete).toHaveBeenCalledWith('/feed/comments/c2');
    expect(screen.queryByText('Good call')).toBeNull();
    expect(button('Comments1')).toBeInTheDocument();
  });

  it('copies the stock and side only, at quantity 1', async () => {
    const user = await open();
    await user.click(button('Copy trade'));
    expect(await screen.findByLabelText('Number of shares')).toHaveValue(1);
    expect(button('Sell 1 share')).toBeInTheDocument();
    expect(screen.getByRole('dialog').textContent).toContain('Price on 27 Nov 2026₹100.00');
    expect(api.post).not.toHaveBeenCalled();
  });

  it('says so when the stock cannot be loaded for a copy', async () => {
    const user = await open();
    api.get.mockRejectedValueOnce(new Error('down'));
    await user.click(button('Copy trade'));
    expect(screen.getByRole('alert')).toHaveTextContent('We could not load TCS.');
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('follows a stock, and the empty Following tab says how', async () => {
    api.put.mockResolvedValue({ data: { ticker: 'TCS', following: true } });
    const user = await open();
    await user.click(button('Follow TCS'));
    expect(api.put).toHaveBeenCalledWith('/feed/follow/TCS');
    expect(button('Unfollow TCS')).toBeInTheDocument();
    await user.click(button('Following'));
    expect(await screen.findByText(/press Follow on one of its posts under All posts/)).toBeInTheDocument();
  });

  it('announces a new post without moving the list or closing comments', async () => {
    const user = await open();
    await user.click(button('Comments1'));
    await user.type(screen.getByLabelText('Your comment'), 'half written');
    const newer = post({ id: 'e2', actor: { label: 'Trader #222222' }, createdAt: '2026-12-30T12:00:00.000Z' });
    act(() => sockets['feed:new'](newer));
    expect(screen.queryByText('Trader #222222')).toBeNull();
    feed = [newer, post()];
    await user.click(button('Show new posts (1)'));
    expect(await screen.findByText('Trader #222222')).toBeInTheDocument();
    expect(screen.getByLabelText('Your comment')).toHaveValue('half written');
  });
});
