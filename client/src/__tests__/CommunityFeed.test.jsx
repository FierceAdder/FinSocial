import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, act, within } from '@testing-library/react';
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
    if (url === '/feed/follow') return { data: [] };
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

  const later = () => { let resolve; const promise = new Promise((r) => { resolve = r; }); return { promise, resolve }; };
  const numbered = (from, to) => Array.from({ length: from - to + 1 }, (_, i) => post({
    id: `p${from - i}`, actor: { label: `Trader ${from - i}` },
    createdAt: new Date(Date.UTC(2026, 11, 30, 10, 0, from - i)).toISOString(),
  }));

  it('survives a reaction and a follow answered after the tab changed', async () => {
    const reaction = later();
    const follow = later();
    api.put.mockImplementation((url) => (url.endsWith('reaction') ? reaction.promise : follow.promise));
    const user = await open();
    await user.click(button('I agree2'));
    const second = within(render(<CommunityFeed />).container);
    await second.findByText('Trader #A1B2C3');
    await user.click(second.getByRole('button', { name: 'Follow TCS' }));
    api.get.mockReturnValue(new Promise(() => {})); // both new tabs are still loading
    await user.click(screen.getAllByRole('button', { name: 'Following' })[0]);
    await user.click(screen.getAllByRole('button', { name: 'Following' })[1]);
    await act(async () => {
      reaction.resolve({ data: { myReaction: 'agree' } });
      follow.resolve({ data: { following: true } });
    });
    expect(screen.getAllByText('Loading the feed…')).toHaveLength(2);
  });

  it('does not fill the new tab with a late answer for the old one', async () => {
    const all = later();
    const plain = api.get.getMockImplementation();
    api.get.mockImplementation((url, config) => (url === '/feed' && !config ? all.promise : plain(url, config)));
    const user = userEvent.setup();
    render(<CommunityFeed />);
    await user.click(button('Following'));
    await screen.findByText(/Nothing from stocks you follow yet/);
    await act(async () => all.resolve({ data: [post()] }));
    expect(screen.queryByText('Trader #A1B2C3')).toBeNull();
  });

  it('counts a new post on a followed stock with nothing on screen, and drops unfollowed ones', async () => {
    const plain = api.get.getMockImplementation();
    let followedFeed = [];
    api.get.mockImplementation(async (url, config) => {
      if (url === '/feed/follow') return { data: ['INFY', 'TCS'] };
      if (config?.params?.following) return { data: followedFeed };
      return plain(url, config);
    });
    const user = await open();
    await user.click(button('Following'));
    await screen.findByText(/Nothing from stocks you follow yet/);
    const infy = post({ id: 'e2', actor: { label: 'Trader #222222' }, following: true, createdAt: '2026-12-30T12:00:00.000Z', payload: { ticker: 'INFY', quantity: 1 } });
    act(() => sockets['feed:new'](infy));
    followedFeed = [infy];
    await user.click(button('Show new posts (1)'));
    expect(await screen.findByText('Trader #222222')).toBeInTheDocument();

    api.delete.mockResolvedValue({ data: { following: false } });
    await user.click(button('Unfollow INFY'));
    expect(screen.getByText('Trader #222222')).toBeInTheDocument();
    const tcs = post({ id: 'e3', actor: { label: 'Trader #333333' }, following: true, createdAt: '2026-12-30T13:00:00.000Z' });
    act(() => sockets['feed:new'](infy));
    act(() => sockets['feed:new'](tcs));
    followedFeed = [tcs];
    await user.click(button('Show new posts (1)'));
    expect(await screen.findByText('Trader #333333')).toBeInTheDocument();
    expect(screen.queryByText('Trader #222222')).toBeNull();
  });

  it('shows older posts from the last one held', async () => {
    const plain = api.get.getMockImplementation();
    api.get.mockImplementation(async (url, config) => {
      if (url !== '/feed') return plain(url, config);
      return { data: config?.params?.before ? numbered(5, 1) : numbered(25, 6) };
    });
    const user = userEvent.setup();
    render(<CommunityFeed />);
    await user.click(await screen.findByRole('button', { name: 'Show older posts' }));
    expect(api.get).toHaveBeenLastCalledWith('/feed', { params: { before: '2026-12-30T10:00:06.000Z_p6' } });
    expect(await screen.findByText('Trader 1')).toBeInTheDocument();
    expect(screen.getAllByRole('listitem')).toHaveLength(25);
    expect(screen.queryByRole('button', { name: 'Show older posts' })).toBeNull();
  });

  it('reads back to the posts on screen when more than a page arrived', async () => {
    const plain = api.get.getMockImplementation();
    let newest = 3;
    api.get.mockImplementation(async (url, config) => {
      if (url !== '/feed') return plain(url, config);
      const top = config?.params?.before ? Number(config.params.before.split('_p')[1]) - 1 : newest;
      return { data: numbered(top, Math.max(1, top - 19)) };
    });
    const user = userEvent.setup();
    render(<CommunityFeed />);
    await screen.findByText('Trader 3');
    newest = 48;
    act(() => sockets['feed:new'](numbered(48, 48)[0]));
    await user.click(button('Show new posts (1)'));
    await screen.findByText('Trader 48');
    expect(screen.getAllByRole('listitem')).toHaveLength(48);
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
