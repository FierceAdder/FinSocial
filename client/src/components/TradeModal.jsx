import { useEffect, useRef, useState } from 'react';
import apiClient from '../api/client';
import Modal from './Modal';
import PageState from './PageState';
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
  let most = Math.floor(cash / price);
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
  const [error, setError] = useState('');
  const [done, setDone] = useState(null); // the server's answer
  const busy = useRef(false); // set at once, so a double click cannot send two orders

  useEffect(() => {
    apiClient.get('/portfolio')
      .then((r) => setAccount({
        cash: r.data.balance,
        owned: r.data.holdings.find((h) => h.stockId === stock.id)?.qty ?? 0,
      }))
      .catch(() => setLoadFailed(true));
  }, [stock.id, attempt]);

  const quantity = Number(text);
  const blocked = account && blockReason({
    side, text, quantity, price: stock.price, ...account, ticker: stock.displayTicker,
  });
  const total = Number.isInteger(quantity) && quantity > 0 ? stock.price * quantity : null;

  const submit = async (e) => {
    e.preventDefault();
    if (!account || blocked || busy.current) return;
    busy.current = true;
    setSending(true);
    setError('');
    try {
      const { data } = await apiClient.post('/trades/execute', {
        stockId: stock.id, side, quantity, reason: reason || undefined,
      });
      // The pages behind must not show what was cached before this order.
      invalidatePortfolioCache();
      setDashboardCache({ portfolioStats: null, fetchedAt: 0 });
      setDone(data);
      onTraded?.(data);
    } catch (err) {
      setError(err.response?.data?.error
        || 'We could not reach the server. Check your portfolio before trying again.');
      busy.current = false;
    } finally {
      setSending(false);
    }
  };

  return (
    <Modal title={`Trade ${stock.displayTicker}`} onClose={onClose}>
      {done ? (
        <div className="trade-done">
          <p role="status">
            {done.trade.side === 'BUY' ? 'Bought' : 'Sold'} {shares(done.trade.quantity)} of {stock.displayTicker} at{' '}
            <strong className="mono">{rupees(done.trade.executionPrice)}</strong> each,{' '}
            <span className="mono">{rupees(done.trade.totalValue)}</span> in all.
            You now have <span className="mono">{rupees(done.newBalance)}</span> in cash.
          </p>
          <button type="button" className="btn btn-primary trade-submit" autoFocus onClick={onClose}>Done</button>
        </div>
      ) : !account ? (
        <PageState error={loadFailed && 'We could not load your cash and shares.'} onRetry={() => { setLoadFailed(false); setAttempt((n) => n + 1); }}>
          Loading your cash and shares…
        </PageState>
      ) : (
        <form onSubmit={submit} noValidate>
          <div className="trade-tabs">
            {['BUY', 'SELL'].map((s) => (
              <button key={s} type="button" className={`trade-tab ${side === s ? 'active' : ''}`} data-side={s}
                aria-pressed={side === s} onClick={() => { setSide(s); setError(''); }}>
                {s === 'BUY' ? 'Buy' : 'Sell'}
              </button>
            ))}
          </div>
          <dl className="trade-facts">
            <div><dt>Cash</dt><dd className="mono">{rupees(account.cash)}</dd></div>
            <div><dt>You own</dt><dd className="mono">{shares(account.owned)}</dd></div>
            <div>
              <dt>Price on {formatMarketDate(stock.lastUpdated)}</dt>
              <dd className="mono">{rupees(stock.price)}</dd>
            </div>
          </dl>
          <div className="form-group">
            <label className="form-label" htmlFor="trade-quantity">Number of shares</label>
            <input id="trade-quantity" className="form-input" type="number" inputMode="numeric" min="1" step="1"
              value={text} aria-invalid={Boolean(blocked) || undefined}
              aria-describedby={blocked ? 'trade-blocked' : undefined}
              onChange={(e) => { setText(e.target.value); setError(''); }} />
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
          {error && <p className="form-error" role="alert">{error}</p>}
          <button className="btn btn-primary trade-submit" type="submit" disabled={Boolean(blocked) || sending}>
            {sending ? 'Placing order…' : `${side === 'BUY' ? 'Buy' : 'Sell'} ${blocked ? 'shares' : shares(quantity)}`}
          </button>
        </form>
      )}
    </Modal>
  );
}
