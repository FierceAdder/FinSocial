import './visuals.css';

const EDGE = 8; // percent at each end of the scale

/** How far the model expects a share to move either way, against a tick for its usual move. Text beside it says the same. */
export default function SwingGauge({ expected, usual }) {
  const at = (pct) => Math.min(pct / EDGE, 1) * 50;
  return (
    <div className="swing" aria-hidden="true">
      <div className="swing-track">
        <span className="swing-fill" style={{ left: `${50 - at(expected)}%`, right: `${50 - at(expected)}%` }} />
        <i style={{ left: `${50 - at(usual)}%` }} /><i style={{ left: `${50 + at(usual)}%` }} />
        <b />
      </div>
      <div className="swing-scale">
        <span style={{ left: `${50 - at(expected)}%` }}>-{expected.toFixed(1)}%</span>
        <span style={{ left: `${50 + at(expected)}%` }}>+{expected.toFixed(1)}%</span>
      </div>
    </div>
  );
}
