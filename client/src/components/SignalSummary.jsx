import { formatMarketDate } from '../hooks/useMarketDate';
import SwingGauge from './SwingGauge';

const LEVELS = { wild: 'Bigger than usual', usual: 'About usual', calm: 'Smaller than usual' };
const CALLS = { UP: 'Up', FLAT: 'Flat', DOWN: 'Down' };

/** The expected swing leads; the direction is a weak guess and is always labelled as one. */
export default function SignalSummary({ signal, compact = false }) {
  // Only the model's own rows are signals. A no_signal row carries the reason there is none.
  if (signal?.source !== 'model') {
    return (
      <div className="signal-summary">
        <p className="signal-none">No signal</p>
        {signal?.source === 'no_signal' && <p className="signal-note">{signal.reasoning.replace(/\.(NS|BO)\b/g, '')}</p>}
      </div>
    );
  }
  if (compact) {
    return (
      <div className="signal-summary">
        <strong className="signal-swing">Within {signal.expectedSwing.toFixed(1)}% either way</strong>
        <p>{LEVELS[signal.swingLevel]} ({signal.usualSwing.toFixed(1)}%)</p>
      </div>
    );
  }
  return (
    <div className="signal-summary">
      <span className={`badge ${signal.swingLevel === 'wild' ? 'badge-ink' : 'badge-gray'}`}>{LEVELS[signal.swingLevel]}</span>
      <SwingGauge expected={signal.expectedSwing} usual={signal.usualSwing} />
      {/* "6 times in 10": share_of_moves_within_expected_pct in ml-service/models/metrics.json, tested there. */}
      <p className="signal-swing">
        About 6 times in 10, it moves less than {signal.expectedSwing.toFixed(1)}% (up or down) over 5 trading days.
        For this share, {signal.usualSwing.toFixed(1)}% is usual.
      </p>
      <p>Direction guess: {CALLS[signal.verdict]}, {signal.confidence}%. No better than a coin toss between up and down.</p>
      <p className="signal-note">From prices up to {formatMarketDate(signal.asOf)}.</p>
    </div>
  );
}
