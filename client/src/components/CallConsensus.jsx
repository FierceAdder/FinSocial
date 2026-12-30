import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import apiClient from '../api/client';
import PageState from './PageState';
import { Tally } from './CallCard';
import Term from './Term';
import { APP_BASE } from '../constants/routes';
import './calls.css';

/** What people here call on one stock, kept apart from the model's figures. */
export default function CallConsensus({ stock }) {
  const [state, setState] = useState(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    apiClient.get('/calls', { params: { stockId: stock.id } })
      .then((r) => { if (active) setState({ counts: r.data.consensus[0] }); })
      .catch(() => { if (active) setState({ failed: true }); });
    return () => { active = false; };
  }, [stock.id, attempt]);

  return (
    <div className="card call-consensus">
      <div className="card-title">Community calls</div>
      {!state || state.failed ? (
        <PageState error={state?.failed && 'Community calls are not available right now.'} onRetry={() => { setState(null); setAttempt((n) => n + 1); }}>
          Loading calls…
        </PageState>
      ) : (
        <p>{state.counts ? <>Open calls: <Tally {...state.counts} /></> : 'No open calls on this stock yet.'}</p>
      )}
      <p className="call-meta"><Term id="buy-signal">BUY</Term> and <Term id="sell-signal">SELL</Term> calls are people&apos;s practice guesses, not advice.</p>
      <Link className="btn" to={`${APP_BASE}/signals?ticker=${encodeURIComponent(stock.ticker)}`}>Post a call</Link>
    </div>
  );
}
