import { formatMarketDate } from '../hooks/useMarketDate';

const LEVELS = { wild: 'Bigger than usual', usual: 'About usual', calm: 'Smaller than usual' };
const CALLS = { UP: 'Up', FLAT: 'Flat', DOWN: 'Down' };

/** The expected swing leads; the direction is a weak guess and is always labelled as one. */
export default function SignalSummary({ signal }) {
  // Only the model's own rows are signals. A no_signal row carries the reason there is none.
  if (signal?.source !== 'model') {
    return (
      <div className="signal-summary">
        <p className="signal-none">No signal</p>
        {signal?.source === 'no_signal' && <p className="signal-note">{signal.reasoning.replace(/\.(NS|BO)\b/g, '')}</p>}
      </div>
    );
  }
  return (
    <div className="signal-summary">
      <span className="badge badge-gray">{LEVELS[signal.swingLevel]}</span>
      <p className="signal-swing">
        Likely to move about {signal.expectedSwing.toFixed(1)}% over 5 trading days.
        Usual for this share: {signal.usualSwing.toFixed(1)}%.
      </p>
      <p>Direction guess: {CALLS[signal.verdict]}, {signal.confidence}%. Barely better than chance.</p>
      <p className="signal-note">From prices up to {formatMarketDate(signal.asOf)}.</p>
    </div>
  );
}
