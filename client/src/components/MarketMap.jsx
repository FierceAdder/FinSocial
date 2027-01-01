import { signedPct } from '../utils/money';
import './visuals.css';

const FULL = 3; // a move this big, in percent, gets the strongest colour

/** Every listed share as a tile: green rose, red fell, and a stronger colour is a bigger move. */
export default function MarketMap({ stocks, onOpen }) {
  const rows = stocks.filter((s) => s.changePct != null).sort((a, b) => b.changePct - a.changePct);
  if (!rows.length) return null;
  const up = rows.filter((s) => s.changePct > 0).length;
  const down = rows.filter((s) => s.changePct < 0).length;
  return (
    <>
      <p className="dashboard-section-desc">On the last market day, {up} rose and {down} fell. A stronger colour is a bigger move.</p>
      <ul className="market-map">
        {rows.map((s, i) => {
          const name = s.displayTicker || s.ticker;
          const strength = Math.min(Math.abs(s.changePct) / FULL, 1);
          return (
            <li key={s.ticker} style={{ '--i': i }}>
              <button
                type="button"
                className={s.changePct > 0 ? 'is-up' : s.changePct < 0 ? 'is-down' : undefined}
                style={{ '--s': `${Math.round(10 + strength * 62)}%` }}
                title={s.name}
                onClick={() => onOpen(s.ticker)}
              >
                <strong>{name}</strong>
                <span>{signedPct(s.changePct)}</span>
              </button>
            </li>
          );
        })}
      </ul>
    </>
  );
}
