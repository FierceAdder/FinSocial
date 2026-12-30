import { useEffect, useRef, useState } from 'react';
import { Check } from 'lucide-react';
import apiClient from '../api/client';
import { useSocket } from '../hooks/useSocket';
import PageState from './PageState';
import TradeModal from './TradeModal';

const REACTIONS = [['agree', 'I agree'], ['curious', 'Tell me more'], ['cautious', 'Looks risky']];
const MAX_COMMENT_LENGTH = 500;
const PAGE = 20; // the server's page of posts
const MAX_CATCH_UP = 10; // pages read back to reach the posts on screen

const shares = (n) => `${n} ${n === 1 ? 'share' : 'shares'}`;
const newestFirst = (a, b) => String(b.createdAt).localeCompare(String(a.createdAt)) || String(b.id).localeCompare(String(a.id));
const merge = (more, held) => {
  const ids = new Set(more.map((p) => p.id));
  return [...more, ...held.filter((p) => !ids.has(p.id))].sort(newestFirst);
};
const cursorOf = (post) => `${post.createdAt}_${post.id}`;
function fetchPosts(following, before) {
  const params = { ...(following && { following: 1 }), ...(before && { before }) };
  return apiClient.get('/feed', Object.keys(params).length ? { params } : undefined).then((r) => r.data);
}
const serverError = (err, fallback) => err.response?.data?.error || fallback;

function timeAgo(date) {
  const seconds = Math.max(0, Math.floor((new Date() - new Date(date)) / 1000));
  if (seconds < 60) return `${seconds}s ago`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)}h ago`;
  return `${Math.floor(seconds / 86400)}d ago`;
}

function Comments({ postId, onCount }) {
  const [comments, setComments] = useState([]);
  const [next, setNext] = useState(null);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [text, setText] = useState('');
  const [error, setError] = useState('');
  const busy = useRef(false);
  const input = useRef(null);
  const url = `/feed/${postId}/comments`;

  // By id, so a comment posted here is not listed twice when its page is loaded later.
  const add = (more) => setComments((prev) => [...new Map([...prev, ...more].map((c) => [c.id, c])).values()]
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt)));

  const load = (after) => apiClient.get(url, after ? { params: { after } } : undefined)
    .then(({ data }) => {
      add(data.comments);
      setNext(data.next);
    })
    .catch(() => setLoadFailed(true))
    .finally(() => setLoading(false));
  useEffect(() => { load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const loadAgain = () => {
    setLoading(true);
    setLoadFailed(false);
    load(next);
  };

  const submit = async (e) => {
    e.preventDefault();
    if (busy.current) return;
    if (!text.trim()) { setError('Write something first.'); return; }
    busy.current = true;
    setError('');
    try {
      const { data } = await apiClient.post(url, { body: text });
      add([data]);
      onCount(1);
      setText('');
    } catch (err) {
      setError(serverError(err, 'Your comment could not be posted.'));
    } finally {
      busy.current = false;
    }
  };

  const remove = async (id) => {
    setError('');
    try {
      await apiClient.delete(`/feed/comments/${id}`);
      setComments((prev) => prev.filter((c) => c.id !== id));
      onCount(-1);
      input.current?.focus(); // the button that had focus is gone
    } catch (err) {
      setError(serverError(err, 'Your comment could not be deleted.'));
    }
  };

  return (
    <div className="feed-comments">
      <ul>
        {comments.map((c) => (
          <li key={c.id}>
            <div className="feed-comment-text">
              <strong>{c.actor.label}</strong> <span className="feed-time">{timeAgo(c.createdAt)}</span>
              <p>{c.body}</p>
            </div>
            {c.isOwn && (
              <button type="button" className="feed-btn" aria-label={`Delete your comment: ${c.body.slice(0, 40)}`} onClick={() => remove(c.id)}>
                Delete
              </button>
            )}
          </li>
        ))}
      </ul>
      {loading && <p role="status">Loading comments…</p>}
      {loadFailed && (
        <p role="alert">
          We could not load comments. <button type="button" className="feed-btn" onClick={loadAgain}>Try again</button>
        </p>
      )}
      {!loading && !loadFailed && !comments.length && <p>No comments yet.</p>}
      {next && !loading && !loadFailed && (
        <button type="button" className="feed-btn" onClick={loadAgain}>Show more comments</button>
      )}
      <form onSubmit={submit}>
        <textarea
          ref={input}
          className="form-input"
          rows={2}
          maxLength={MAX_COMMENT_LENGTH}
          aria-label="Your comment"
          placeholder="Ask why, or say what you see"
          value={text}
          onChange={(e) => { setText(e.target.value); setError(''); }}
        />
        <button type="submit" className="btn btn-sm">Post</button>
      </form>
      {error && <p className="form-error" role="alert">{error}</p>}
    </div>
  );
}

function FeedPost({ post, onPatch, onFollow, onCopy }) {
  const [open, setOpen] = useState(false);
  const [error, setError] = useState('');
  const busy = useRef(false);
  const { side = 'BUY', ticker, quantity, reason } = post.payload || {};

  // One action at a time per post, so answers cannot arrive out of order.
  const run = async (fallback, action) => {
    if (busy.current) return;
    busy.current = true;
    setError('');
    try {
      await action();
    } catch (err) {
      setError(serverError(err, fallback));
    } finally {
      busy.current = false;
    }
  };

  const react = (type) => run('Your reaction could not be saved.', async () => {
    const url = `/feed/${post.id}/reaction`;
    const { data } = post.myReaction === type ? await apiClient.delete(url) : await apiClient.put(url, { type });
    onPatch(post.id, data);
  });

  const follow = () => run('Your follow could not be saved.', async () => {
    const url = `/feed/follow/${encodeURIComponent(ticker)}`;
    const { data } = post.following ? await apiClient.delete(url) : await apiClient.put(url);
    onFollow(ticker, data.following);
  });

  // The stock as it is priced now: the trade popup never takes a price or quantity from the post.
  const copy = () => run(`We could not load ${ticker}. Press Copy trade to try again.`, async () => {
    const { data } = await apiClient.get(`/stocks/${encodeURIComponent(`${ticker}.NS`)}`);
    onCopy({ stock: data, side });
  });

  return (
    <li className="feed-item">
      <div className="feed-av" aria-hidden="true">{post.actor?.initials || '?'}</div>
      <div className="feed-body">
        <strong>{post.actor?.label || 'Community member'}</strong>
        {' '}{side === 'BUY' ? 'bought' : 'sold'}{' '}
        <span className={side === 'BUY' ? 'positive' : 'negative'}>{shares(quantity)}</span>
        {' of '}<strong>{ticker}</strong>
        {reason && <p className="feed-reason">&quot;{reason}&quot;</p>}
        <div className="feed-time">{timeAgo(post.createdAt)}</div>

        <div className="feed-row">
        <div className="feed-actions" role="group" aria-label={`Your reaction to the ${ticker} trade`}>
          {REACTIONS.map(([type, label]) => (
            <button key={type} type="button" className="feed-btn" aria-pressed={post.myReaction === type} onClick={() => react(type)}>
              {post.myReaction === type && <Check size={14} aria-hidden />}
              {label}
              {post.reactions?.[type] > 0 && <span className="mono">{post.reactions[type]}</span>}
            </button>
          ))}
        </div>
        <div className="feed-actions">
          <button type="button" className="feed-btn feed-quiet" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
            Comments{post.commentCount > 0 && <span className="mono">{post.commentCount}</span>}
          </button>
          <button type="button" className="feed-btn feed-quiet" onClick={follow}>
            {post.following ? `Unfollow ${ticker}` : `Follow ${ticker}`}
          </button>
          {!post.isOwn && <button type="button" className="feed-btn feed-quiet" onClick={copy}>Copy trade</button>}
        </div>
        </div>
        {error && <p className="form-error" role="alert">{error}</p>}
        {open && <Comments postId={post.id} onCount={(by) => onPatch(post.id, (p) => ({ commentCount: (p.commentCount || 0) + by }))} />}
      </div>
    </li>
  );
}

export default function CommunityFeed({ onTraded }) {
  const [following, setFollowing] = useState(false);
  const [posts, setPosts] = useState(null);
  const [failed, setFailed] = useState(false);
  const [waiting, setWaiting] = useState([]); // { id, ticker } announced and perhaps not yet shown
  const [followed, setFollowed] = useState(() => new Set());
  const [more, setMore] = useState(false); // there may be older posts
  const [older, setOlder] = useState('idle'); // 'idle' | 'loading' | 'failed'
  const [trade, setTrade] = useState(null); // { stock, side }
  const latest = useRef(0); // only the newest load of the top of the feed is used
  const list = useRef(null);
  const view = useRef(0); // changes when the list is replaced, so a late older page is dropped
  const olderBusy = useRef(false);

  const load = (onlyFollowed) => {
    const request = ++latest.current;
    return fetchPosts(onlyFollowed)
      .then((data) => {
        if (request !== latest.current) return;
        setPosts(data);
        setMore(data.length === PAGE);
        setFailed(false);
      })
      .catch(() => {
        if (request === latest.current) setFailed(true);
      });
  };
  useEffect(() => {
    load(false);
    apiClient.get('/feed/follow')
      .then(({ data }) => setFollowed((prev) => new Set([...prev, ...data])))
      .catch(() => {}); // the posts on screen still say which stocks are followed
  }, []);

  // A new post is only announced: putting it in would move what somebody is reading.
  // Every one is noted, and which to count is decided when drawing, so none is lost while loading.
  useSocket({
    'feed:new': (event) => setWaiting((prev) => (
      prev.some((w) => w.id === event.id) ? prev : [...prev, { id: event.id, ticker: event.payload?.ticker }]
    )),
  });

  const shown = new Set(posts?.map((p) => p.id));
  const isFollowed = (ticker) => followed.has(ticker) || posts?.some((p) => p.following && p.payload?.ticker === ticker);
  const fresh = posts ? waiting.filter((w) => !shown.has(w.id) && (!following || isFollowed(w.ticker))).length : 0;

  const reset = () => {
    view.current += 1;
    olderBusy.current = false;
    setOlder('idle');
  };

  const choose = (onlyFollowed) => {
    reset();
    setFollowing(onlyFollowed);
    setPosts(null);
    setWaiting([]);
    setFailed(false);
    load(onlyFollowed);
  };

  // Reads back until it meets the posts on screen. Those stay, so open comments are not lost.
  const showNew = async () => {
    const request = ++latest.current;
    const announced = new Set(waiting.map((w) => w.id));
    const newest = posts.find((p) => !following || p.following)?.createdAt;
    list.current.scrollTop = 0;
    list.current.focus(); // this button is about to go
    try {
      let page = await fetchPosts(following);
      let found = page;
      const short = () => newest && page.length === PAGE && page[PAGE - 1].createdAt >= newest;
      for (let read = 1; short() && read < MAX_CATCH_UP; read += 1) {
        page = await fetchPosts(following, cursorOf(page[PAGE - 1]));
        found = merge(page, found);
      }
      if (request !== latest.current) return;
      if (short() || !newest) {
        // Too far behind to join up: start from the top, and the rest is under "Show older posts".
        reset();
        setPosts(found);
        setMore(page.length === PAGE);
      } else {
        setPosts((prev) => prev && merge(found, prev.filter((p) => !following || p.following)));
      }
      setWaiting((prev) => prev.filter((w) => !announced.has(w.id)));
      setFailed(false);
    } catch {
      if (request === latest.current) setFailed(true);
    }
  };

  const showOlder = async () => {
    if (olderBusy.current) return;
    olderBusy.current = true;
    setOlder('loading');
    const at = view.current;
    try {
      const page = await fetchPosts(following, cursorOf(posts[posts.length - 1]));
      if (at !== view.current) return;
      setPosts((prev) => prev && merge(page, prev));
      setMore(page.length === PAGE);
      if (page.length < PAGE) list.current.focus({ preventScroll: true }); // the button is about to go
      setOlder('idle');
    } catch {
      if (at === view.current) setOlder('failed');
    }
    if (at === view.current) olderBusy.current = false;
  };

  // An answer can arrive after a tab change has emptied the list.
  const patch = (id, change) => setPosts((prev) => prev && prev.map((p) => (
    p.id === id ? { ...p, ...(typeof change === 'function' ? change(p) : change) } : p
  )));
  const setFollow = (ticker, value) => {
    setFollowed((prev) => {
      const next = new Set(prev);
      if (value) next.add(ticker); else next.delete(ticker);
      return next;
    });
    setPosts((prev) => prev && prev.map((p) => (p.payload?.ticker === ticker ? { ...p, following: value } : p)));
  };

  return (
    <section className="card dashboard-feed-card" aria-labelledby="community-feed-heading">
      <div className="feed-head">
        <h2 id="community-feed-heading" className="card-title">Community Feed</h2>
        {fresh > 0 && (
          <button type="button" className="feed-btn" onClick={showNew}>Show new posts ({fresh})</button>
        )}
      </div>
      <div className="feed-tabs">
        {[[false, 'All posts'], [true, 'Following']].map(([value, label]) => (
          <button key={label} type="button" className={`lb-tab ${following === value ? 'active' : ''}`}
            aria-pressed={following === value} onClick={() => following !== value && choose(value)}>
            {label}
          </button>
        ))}
      </div>
      <div ref={list} className="dashboard-feed-scroll" tabIndex={-1}>
        {!posts?.length ? (
          <PageState error={failed && 'We could not load the community feed.'} onRetry={() => { setFailed(false); load(following); }}>
            {!posts && 'Loading the feed…'}
            {posts && (following
              ? 'Nothing from stocks you follow yet. To follow a stock, press Follow on one of its posts under All posts.'
              : 'No activity yet. Make your first trade!')}
          </PageState>
        ) : (
          <>
            {failed && <p className="form-error" role="alert">We could not load new posts.</p>}
            <ul>
              {posts.map((p) => <FeedPost key={p.id} post={p} onPatch={patch} onFollow={setFollow} onCopy={setTrade} />)}
            </ul>
            {more && (
              <div className="feed-older">
                {older === 'failed' && <p className="form-error" role="alert">We could not load older posts.</p>}
                <button type="button" className="feed-btn" aria-disabled={older === 'loading' || undefined} onClick={showOlder}>
                  {older === 'loading' ? 'Loading…' : 'Show older posts'}
                </button>
              </div>
            )}
          </>
        )}
      </div>
      {trade && (
        <TradeModal stock={trade.stock} initialSide={trade.side} onClose={() => setTrade(null)} onTraded={onTraded} />
      )}
    </section>
  );
}
