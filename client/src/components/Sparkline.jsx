import './visuals.css';

/** The last month of closing prices as one line. `label` is read out instead. */
export default function Sparkline({ values, width = 96, height = 28 }) {
  if (!values || values.length < 2) return null;
  const lo = Math.min(...values);
  const span = Math.max(...values) - lo || 1;
  const points = values.map((v, i) => `${((i / (values.length - 1)) * (width - 4) + 2).toFixed(1)},${(height - 3 - ((v - lo) / span) * (height - 6)).toFixed(1)}`);
  const change = ((values.at(-1) - values[0]) / values[0]) * 100;
  return (
    <svg className={`spark ${change >= 0 ? 'is-up' : 'is-down'}`} width={width} height={height} viewBox={`0 0 ${width} ${height}`} role="img" aria-label={`${change >= 0 ? 'Up' : 'Down'} ${Math.abs(change).toFixed(1)}% over ${values.length} market days`}>
      <polyline points={points.join(' ')} pathLength="1" />
      <circle cx={points.at(-1).split(',')[0]} cy={points.at(-1).split(',')[1]} r="2" />
    </svg>
  );
}
