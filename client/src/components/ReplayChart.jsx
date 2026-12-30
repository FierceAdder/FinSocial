import './replay.css';

const SLOT = 10;
const SLOTS = 95;
const PRICE_H = 320;
const HEIGHT = 400;

const pct = (from, to) => ((to - from) / from) * 100;
const change = (v) => (Math.abs(v) < 0.05 ? 'was unchanged' : `${v > 0 ? 'rose' : 'fell'} ${Math.abs(v).toFixed(1)}%`);

function describe(bars, outcome) {
  const last = bars[bars.length - 1].c;
  const low = Math.round(Math.min(...bars.map((b) => b.l)));
  const high = Math.round(Math.max(...bars.map((b) => b.h)));
  let text = `Price chart of ${bars.length} trading days. Over the whole period the price ${change(pct(bars[0].c, last))}, `
    + `moving between ${low} and ${high} on a scale where the last close is 100. `
    + `In the final 10 days it ${change(pct(bars.at(-11)?.c ?? bars[0].c, last))}.`;
  if (outcome.length) text += ` In the next ${outcome.length} days it ${change(pct(last, outcome.at(-1).c))}.`;
  return text;
}

function ticks(lo, hi) {
  const raw = (hi - lo) / 4;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 5, 10].find((m) => m * mag >= raw) * mag;
  const out = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi; v += step) out.push(v);
  return out;
}

function Candle({ bar, x, y, maxVolume }) {
  const up = bar.c >= bar.o;
  const top = y(Math.max(bar.o, bar.c));
  const volume = (Math.min(bar.v, maxVolume) / maxVolume) * (HEIGHT - PRICE_H - 12);
  return (
    <>
      <rect className="replay-volume" x={x + 1.5} width={SLOT - 3} y={HEIGHT - volume} height={volume} />
      <g className={`replay-candle ${up ? 'is-up' : 'is-down'}`}>
        <line x1={x + SLOT / 2} x2={x + SLOT / 2} y1={y(bar.h)} y2={y(bar.l)} />
        <rect x={x + 1.3} width={SLOT - 2.6} y={top} height={Math.max(y(Math.min(bar.o, bar.c)) - top, 1.5)} />
      </g>
    </>
  );
}

export default function ReplayChart({ bars, outcomeBars, revealed }) {
  const outcome = (revealed && outcomeBars) || [];
  const all = [...bars, ...outcome];
  // Room for a 12% move either side of the last close, so the scale holds still at the reveal.
  // shortcut: a bigger 5-day move rescales the chart once; widen the margin if that happens often.
  const lo = Math.min(88, ...all.map((b) => b.l));
  const hi = Math.max(112, ...all.map((b) => b.h));
  const y = (price) => 6 + ((hi - price) / (hi - lo)) * (PRICE_H - 12);
  const maxVolume = Math.max(...bars.map((b) => b.v), 1);
  const lines = ticks(lo, hi);
  const cut = bars.length * SLOT;

  return (
    <figure className="replay-chart">
      <div className="replay-chart-frame" role="img" aria-label={describe(bars, outcome)}>
        <svg viewBox={`0 0 ${SLOTS * SLOT} ${HEIGHT}`} preserveAspectRatio="none" aria-hidden="true">
          <rect className="replay-future" x={cut} width={SLOTS * SLOT - cut} y="0" height={HEIGHT} />
          {lines.map((v) => <line key={v} className="replay-grid" x1="0" x2={SLOTS * SLOT} y1={y(v)} y2={y(v)} />)}
          <g className="replay-past" key={`${bars[0].c}-${bars.at(-1).v}`}>
            {bars.map((b, i) => <Candle key={b.i} bar={b} x={i * SLOT} y={y} maxVolume={maxVolume} />)}
          </g>
          <line className="replay-cut" x1={cut} x2={cut} y1="0" y2={HEIGHT} />
          {outcome.map((b, i) => (
            <g key={b.i} className="replay-outcome" style={{ animationDelay: `${i * 60}ms` }}>
              <Candle bar={b} x={cut + i * SLOT} y={y} maxVolume={maxVolume} />
            </g>
          ))}
        </svg>
        <div className="replay-prices" aria-hidden="true">
          {lines.map((v) => <span key={v} style={{ top: `${(y(v) / HEIGHT) * 100}%` }}>{+v.toFixed(2)}</span>)}
        </div>
        <div className="replay-axis" aria-hidden="true">
          <span>{bars.length} trading days</span>
          <span>Next 5</span>
        </div>
      </div>
      <figcaption>
        Each candle is one day: hollow green ended higher than it began, solid red ended lower.
        <span className="replay-note"> Prices are scaled so the last close is 100. The faint bars show how much was traded.</span>
      </figcaption>
    </figure>
  );
}
