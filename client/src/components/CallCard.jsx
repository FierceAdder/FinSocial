import Term from './Term';
import { formatMarketDate } from '../hooks/useMarketDate';

const DirectionBadge = ({ direction }) => (
  <span className={`badge ${direction === 'BUY' ? 'badge-green' : 'badge-red'}`}>{direction}</span>
);

/** One community call. The reason is someone's own words, so it is only ever rendered as text. */
export default function CallCard({ call, onBack, busy }) {
  const scored = call.status === 'scored';
  return (
    <article className="card call-card" id={`call-${call.id}`} tabIndex={-1}>
      <h3 className="call-head">
        <DirectionBadge direction={call.direction} /> {call.displayTicker}
        <span className="call-name">{call.stockName}</span>
      </h3>
      <p className="call-meta">
        By <strong>{call.author}</strong>
        {call.record && `. ${call.record.right} of ${call.record.total} ${call.record.total === 1 ? 'call was' : 'calls were'} right`}
      </p>
      <p className="call-reason">{call.reason}</p>
      <p className="call-meta">Called at ₹{call.entryPrice.toFixed(2)}, the close on {formatMarketDate(call.barDate)} when the call was posted.</p>
      {scored && (
        <p className="call-result">
          {call.correct ? 'Right' : 'Not right'}: the price {call.returnPct < 0 ? 'fell' : 'rose'}{' '}
          {Math.abs(call.returnPct).toFixed(2)}% in 5 trading days.
        </p>
      )}
      <div className="call-foot">
        <span className="call-meta">
          {call.backers} {call.backers === 1 ? 'person' : 'people'} backed this{scored ? ' before the result' : ''}
        </span>
        {!scored && call.isOwn && <span className="badge badge-gray">Your call</span>}
        {!scored && !call.isOwn && (
          <button
            type="button"
            className={`btn ${call.backed ? 'btn-primary' : ''}`}
            id={`back-${call.id}`}
            aria-disabled={busy} // not disabled, which would drop keyboard focus
            onClick={() => onBack(call)}
          >
            {call.backed ? '✓ Backed' : 'Back this call'}
          </button>
        )}
      </div>
    </article>
  );
}

/** "4 BUY, 1 SELL (5 people)" for one row of consensus. */
export function Tally({ buy, sell }) {
  return (
    <>
      {buy} <Term id="buy-signal">BUY</Term>, {sell} <Term id="sell-signal">SELL</Term> ({buy + sell}{' '}
      {buy + sell === 1 ? 'person' : 'people'})
    </>
  );
}
