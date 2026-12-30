import { useCallback, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import apiClient from '../api/client';
import CallCard, { Tally } from '../components/CallCard';
import Modal from '../components/Modal';
import PageState from '../components/PageState';
import SignalSummary from '../components/SignalSummary';
import Term from '../components/Term';
import { formatMarketDate } from '../hooks/useMarketDate';
import { APP_BASE } from '../constants/routes';
import '../components/calls.css';

/** Data from one GET, with its error and a way to load it again. */
function useLoad(url) {
  const [data, setData] = useState(null);
  const [failed, setFailed] = useState(false);
  const load = useCallback(() => {
    setFailed(false);
    return apiClient.get(url).then((r) => setData(r.data)).catch(() => setFailed(true));
  }, [url]);
  useEffect(() => { load(); }, [load]);
  return { data, failed, load };
}

function CallForm({ stocks, ticker, onClose, onPosted }) {
  const [stockId, setStockId] = useState(stocks.find((s) => s.ticker === ticker)?.id ?? '');
  const [direction, setDirection] = useState('');
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const [sending, setSending] = useState(false);
  const stock = stocks.find((s) => s.id === stockId);
  const length = reason.trim().length;

  const submit = async (e) => {
    e.preventDefault();
    if (!stockId) return setError('Pick a stock.');
    if (!direction) return setError('Pick BUY or SELL.');
    if (length < 20) return setError('The reason needs at least 20 characters.');
    setError('');
    setSending(true);
    try {
      await apiClient.post('/calls', { stockId, direction, reason });
      onPosted();
    } catch (err) {
      setError(err.response?.data?.error || 'We could not post your call. Please try again.');
      setSending(false);
    }
  };

  return (
    <Modal title="Post a call" onClose={onClose}>
      <form className="calls-page" onSubmit={submit} noValidate>
        <div className="form-group">
          <label className="form-label" htmlFor="call-stock">Stock</label>
          <select id="call-stock" className="form-input" value={stockId} onChange={(e) => setStockId(e.target.value)}>
            <option value="">Pick a stock</option>
            {stocks.map((s) => <option key={s.id} value={s.id}>{s.displayTicker} · {s.name}</option>)}
          </select>
          {stock && (
            <p className="form-hint">
              Your call starts from ₹{stock.price.toFixed(2)}, the close on {formatMarketDate(stock.lastUpdated)}.
            </p>
          )}
        </div>
        <fieldset className="form-group call-choices">
          <legend className="form-label">Your call</legend>
          {['BUY', 'SELL'].map((d) => (
            <label key={d} className="call-choice">
              <input type="radio" name="direction" value={d} checked={direction === d} onChange={() => setDirection(d)} />
              {d}
            </label>
          ))}
        </fieldset>
        <div className="form-group">
          <label className="form-label" htmlFor="call-reason">Why? Others will read this.</label>
          <textarea
            id="call-reason" className="form-input" rows="4" maxLength={500} value={reason}
            onChange={(e) => setReason(e.target.value)} aria-describedby="call-reason-hint"
          />
          <p className="form-hint" id="call-reason-hint">{length} of 500 characters, at least 20.</p>
        </div>
        <p className="calls-note">A call is right if the price moves more than 1.5% your way after 5 trading days. It cannot be edited.</p>
        {error && <p className="form-error" role="alert">{error}</p>}
        <button type="submit" className="btn btn-primary" disabled={sending}>{sending ? 'Posting…' : 'Post call'}</button>
      </form>
    </Modal>
  );
}

function Community({ calls, onBack, busy, error }) {
  const { data, failed, load } = calls;
  if (!data) {
    return <PageState error={failed && 'We could not load the community calls.'} onRetry={load}>Loading calls…</PageState>;
  }
  return (
    <>
      <p className="calls-note">
        A <Term id="buy-signal">BUY</Term> call says the price will rise. A <Term id="sell-signal">SELL</Term> call says it will fall.
        A call is right if the price moves more than 1.5% that way after 5 trading days (days the market is open).
        These calls do not count towards mentor status, because past prices can be looked up.
        A person&apos;s record of right calls can be raised the same way. This is practice, not investment advice.
      </p>
      <div className="card">
        <div className="card-title">What people here call</div>
        {data.consensus.length ? (
          <ul className="calls-consensus-list">
            {data.consensus.map((c) => (
              <li key={c.stockId}>
                <span><strong>{c.displayTicker}</strong>: <Tally {...c} /></span>
                <i aria-hidden="true"><b style={{ flexGrow: c.buy }} /><b className="is-sell" style={{ flexGrow: c.sell }} /></i>
              </li>
            ))}
          </ul>
        ) : <p className="calls-note">No open calls yet.</p>}
      </div>
      {(error || failed) && (
        <p className="form-error" role="alert">{error || 'We could not refresh the calls. Reload the page to see the latest.'}</p>
      )}
      <h2>Open calls, most backed first</h2>
      {data.open.length
        ? data.open.map((c) => <CallCard key={c.id} call={c} onBack={onBack} busy={busy === c.id} />)
        : <p className="calls-note">No open calls yet. Post the first one.</p>}
      {data.scored.length > 0 && (
        <>
          <h2>Results</h2>
          {data.scored.map((c) => <CallCard key={c.id} call={c} />)}
        </>
      )}
    </>
  );
}

function Model({ stocks }) {
  const { data, failed, load } = stocks;
  if (!data?.length) {
    return (
      <PageState error={failed && 'We could not load the model signals.'} onRetry={load}>
        {data ? 'No stocks are listed yet.' : 'Loading model signals…'}
      </PageState>
    );
  }
  // Largest expected move first; stocks without a signal last.
  const swing = (s) => (s.latestSignal?.source === 'model' ? s.latestSignal.expectedSwing : -1);
  return (
    <>
      <p className="calls-note">
        These are a computer model&apos;s figures, not people&apos;s calls. It does not say buy, sell or <Term id="hold">hold</Term>.
        It shows an <Term id="expected-swing">expected swing</Term>. Its <Term id="confidence">confidence</Term> is in a direction
        guess that is weak. This is practice, not investment advice.
      </p>
      <div className="model-list">
        {[...data].sort((a, b) => swing(b) - swing(a)).map((s) => (
          <article className="card" key={s.id}>
            <h3 className="call-head">
              <Link to={`${APP_BASE}/stocks?ticker=${encodeURIComponent(s.ticker)}`}>{s.displayTicker}</Link>
              <span className="call-name">{s.name}</span>
            </h3>
            <SignalSummary signal={s.latestSignal} />
            {s.latestSignal?.source === 'model' && (
              <details>
                <summary>Source and reasoning</summary>
                <p className="call-meta">Source: FinSocial&apos;s computer model, version {s.latestSignal.modelVersion}.</p>
                <p className="call-meta">{s.latestSignal.reasoning}</p>
              </details>
            )}
          </article>
        ))}
      </div>
    </>
  );
}

export default function Signals() {
  const [params, setParams] = useSearchParams();
  const ticker = params.get('ticker'); // set by "Post a call" on a stock
  const [tab, setTab] = useState('community');
  const [posting, setPosting] = useState(Boolean(ticker));
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState('');
  const [answered, setAnswered] = useState(null); // the call just backed, to give focus back to
  const calls = useLoad('/calls');
  const stocks = useLoad('/stocks');

  const close = () => {
    setPosting(false);
    if (ticker) setParams({}, { replace: true });
  };

  // The reload can move the card, which drops focus. Leave it alone if the reader has moved on.
  useEffect(() => {
    if (!answered || document.activeElement !== document.body) return;
    (document.getElementById(`back-${answered.id}`) ?? document.getElementById(`call-${answered.id}`))?.focus();
  }, [answered]);

  const back = async (call) => {
    if (busy) return;
    setBusy(call.id);
    setError('');
    try {
      await apiClient[call.backed ? 'delete' : 'put'](`/calls/${call.id}/back`);
    } catch (err) {
      setError(err.response?.data?.error || 'We could not save that. Please try again.');
    }
    // Reloaded either way: the order follows the backing, and a refused call may have its result now.
    await calls.load();
    setBusy(null);
    setAnswered({ id: call.id });
  };

  return (
    <div className="page calls-page fade-in">
      <div className="calls-head">
        <h1 className="page-title">Signals</h1>
        <button type="button" className="btn btn-primary" disabled={!stocks.data} onClick={() => setPosting(true)}>
          Post a call
        </button>
      </div>
      <div className="forum-tabs" role="group" aria-label="Show">
        {[['community', 'Community calls'], ['model', 'Model signals']].map(([id, label]) => (
          <button
            key={id} type="button" className={`forum-tab ${tab === id ? 'active' : ''}`}
            aria-pressed={tab === id} onClick={() => setTab(id)}
          >
            {label}
          </button>
        ))}
      </div>
      <div style={{ marginTop: 16 }}>
        {tab === 'community' && stocks.failed && (
          <PageState error="We could not load the stocks, so a call cannot be posted yet." onRetry={stocks.load} />
        )}
        {tab === 'community'
          ? <Community calls={calls} onBack={back} busy={busy} error={error} />
          : <Model stocks={stocks} />}
      </div>
      {posting && stocks.data && (
        <CallForm stocks={stocks.data} ticker={ticker} onClose={close} onPosted={() => { close(); setTab('community'); calls.load(); }} />
      )}
    </div>
  );
}
