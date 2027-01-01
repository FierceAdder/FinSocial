import { useEffect, useRef, useState } from 'react';
import apiClient from '../api/client';
import Modal from './Modal';
import PageState from './PageState';
import Term from './Term';
import { formatMarketDate } from '../hooks/useMarketDate';
import { invalidatePortfolioCache } from '../utils/appCache';
import { setDashboardCache } from '../utils/dashboardCache';

const rupees = (n) => `₹${n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const shares = (n) => `${n.toLocaleString('en-IN')} ${n === 1 ? 'share' : 'shares'}`;

/** Why this order cannot go through, or null. Sums are unrounded, like the server's. */
function blockReason({ side, text, quantity, price, cash, owned, ticker }) {
  if (text.trim() === '') return 'Enter how many shares you want.';
  if (!Number.isInteger(quantity) || quantity <= 0) return 'Use a whole number of shares, 1 or more.';
  if (side === 'SELL') {
    if (quantity <= owned) return null;
    return owned
      ? `You only own ${shares(owned)} of ${ticker}.`
      : `You do not own any ${ticker} shares, so there is nothing to sell.`;
  }
  if (price * quantity <= cash) return null;
  // Division can land just under a whole number, so check against the same product used above.
  let most = Math.floor(cash / price);
  while (price * (most + 1) <= cash) most += 1;
  while (most > 0 && price * most > cash) most -= 1;
  return most
    ? `You do not have enough cash. You can buy up to ${shares(most)}.`
    : 'You do not have enough cash for even one share.';
}

/** `stock` needs id, displayTicker, price and lastUpdated. */
export default function TradeModal({ stock, initialSide = 'BUY', initialQuantity = 1, onClose, onTraded }) {
  const [side, setSide] = useState(initialSide);
  const [text, setText] = useState(String(initialQuantity));
  const [reason, setReason] = useState('');
  const [account, setAccount] = useState(null); // { cash, owned }
  const [loadFailed, setLoadFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState(null); // { message } from the server, or { lost: true }
  const [stale, setStale] = useState(false); // an order failed, so the figures are being read again
  const [done, setDone] = useState(null); // the server's answer
  const busy = useRef(false); // set at once, so no second order goes while one is out or the figures are old

  useEffect(() => {
    apiClient.get('/portfolio')
      .then((r) => {
        setAccount({
          cash: r.data.balance,
          owned: r.data.holdings.find((h) => h.stockId === stock.id)?.qty ?? 0,
        });
        setStale(false);
        busy.current = false;
      })
      .catch(() => setLoadFailed(true));
  }, [stock.id, attempt]);

  const reload = () => { setLoadFailed(false); setAttempt((n) => n + 1); };

  const quantity = Number(text);
  const blocked = account && blockReason({
    side, text, quantity, price: stock.price, ...account, ticker: stock.displayTicker,
  });
  const total = Number.isInteger(quantity) && quantity > 0 ? stock.price * quantity : null;
  const waiting = sending || stale;

  // The pages behind must not show what was cached before an order.
  const forget = () => {
    invalidatePortfolioCache();
    setDashboardCache({ portfolioStats: null, fetchedAt: 0 });
  };

  const submit = async (e) => {
    e.preventDefault();
    if (!account || blocked || busy.current) return;
    busy.current = true;
    setSending(true);
    setError(null);
    try {
      const { data } = await apiClient.post('/trades/execute', {
        stockId: stock.id, side, quantity, reason: reason || undefined,
      });
      forget();
      setDone(data);
      onTraded?.(data);
    } catch (err) {
      // No message from the server means no answer about the order: it may have gone through.
      const message = err.response?.data?.error;
      setError(message ? { message } : { lost: true });
      forget();
      setStale(true);
      reload();
    } finally {
      setSending(false);
    }
  };

  const clearRefusal = () => setError((was) => (was?.lost ? was : null));
  const errorText = error && (error.message || `We did not get a reply, so your order may have gone through. ${stale
    ? 'Reading your cash and shares again.'
    : 'The figures here are fresh: compare "You own" before you try again.'}`);
  const result = done && `${done.trade.side === 'BUY' ? 'Bought' : 'Sold'} ${shares(done.trade.quantity)} of ${stock.displayTicker} at ${rupees(done.trade.executionPrice)} each, ${rupees(done.trade.totalValue)} in all. You now have ${rupees(done.newBalance)} in cash.`;

  return (
    <Modal title={`Trade ${stock.displayTicker}`} locked={sending} onClose={() => { if (!sending) onClose(); }}>
      {/* Always in the page, so screen readers announce the text when it arrives. */}
      <p id="trade-result" className="trade-result" role="status">{result}</p>
      {done ? (
        <button type="button" className="btn btn-primary trade-submit" aria-describedby="trade-result" autoFocus onClick={onClose}>Done</button>
      ) : !account ? (
        <PageState error={loadFailed && 'We could not load your cash and shares.'} onRetry={reload}>
          Loading your cash and shares…
        </PageState>
      ) : (
        <form onSubmit={submit} noValidate>
          <div className="trade-tabs">
            {['BUY', 'SELL'].map((s) => (
              <button key={s} type="button" className={`trade-tab ${side === s ? 'active' : ''}`} data-side={s}
                aria-pressed={side === s} onClick={() => { setSide(s); clearRefusal(); }}>
                {s === 'BUY' ? 'Buy' : 'Sell'}
              </button>
            ))}
          </div>
          <p style={{ fontSize: '0.8rem', color: 'var(--text2)', margin: '8px 0' }}>
            This is <Term id="paper-trading">practice trading</Term>. No real money is used.
          </p>
          <dl className="trade-facts">
            <div><dt>Cash</dt><dd className="mono">{rupees(account.cash)}</dd></div>
            <div><dt>You own</dt><dd className="mono">{shares(account.owned)}</dd></div>
            <div>
              <dt><Term id="market-date">Price on {formatMarketDate(stock.lastUpdated)}</Term></dt>
              <dd className="mono">{rupees(stock.price)}</dd>
            </div>
          </dl>
          <div className="form-group">
            <label className="form-label" htmlFor="trade-quantity">Number of shares</label>
            <input id="trade-quantity" className="form-input" type="number" inputMode="numeric" min="1" step="1"
              value={text} aria-invalid={Boolean(blocked) || undefined}
              aria-describedby={blocked ? 'trade-blocked' : undefined}
              onChange={(e) => { setText(e.target.value); clearRefusal(); }} />
            <p id="trade-blocked" className="form-error" role="status">{blocked}</p>
          </div>
          <div className="form-group">
            <label className="form-label" htmlFor="trade-reason">Why? (optional)</label>
            <input id="trade-reason" className="form-input" type="text" maxLength={280}
              placeholder="e.g. Results looked good" value={reason} onChange={(e) => setReason(e.target.value)} />
          </div>
          <dl className="trade-facts">
            <div>
              <dt>{side === 'BUY' ? 'Total cost' : 'You get'}</dt>
              <dd className="mono">{total == null ? '-' : rupees(total)}</dd>
            </div>
            {!blocked && (
              <div>
                <dt>{side === 'BUY' ? 'Cash left' : 'Cash after'}</dt>
                <dd className="mono">{rupees(side === 'BUY' ? account.cash - total : account.cash + total)}</dd>
              </div>
            )}
            {!blocked && side === 'SELL' && (
              <div><dt>Shares left</dt><dd className="mono">{shares(account.owned - quantity)}</dd></div>
            )}
          </dl>
          {error && <p className="form-error" role="alert">{errorText}</p>}
          {stale && loadFailed && <PageState error="We could not load your cash and shares." onRetry={reload} />}
          {/* aria-disabled, not disabled: the button keeps keyboard focus, and submit() refuses on its own. */}
          <button className="btn btn-primary trade-submit" type="submit" aria-disabled={Boolean(blocked) || waiting || undefined}>
            {sending ? 'Placing order…' : `${side === 'BUY' ? 'Buy' : 'Sell'} ${blocked ? 'shares' : shares(quantity)}`}
          </button>
        </form>
      )}
    </Modal>
  );
}
