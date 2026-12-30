import { useEffect, useState } from 'react';
import rounds from '../data/demoRounds.json';
import ReplayChart from './ReplayChart';

const ROUND = rounds[4];
const day = new Date(ROUND.answer.cutDate).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

/** One real round, played once beside the form: the chart draws, then the next five days and the name are uncovered. */
export default function AuthChart() {
  const [revealed, setRevealed] = useState(() => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? true);
  useEffect(() => {
    if (revealed) return undefined;
    const timer = setTimeout(() => setRevealed(true), 2600);
    return () => clearTimeout(timer);
  }, [revealed]);
  return (
    <div className={`auth-chart ${revealed ? 'is-revealed' : ''}`}>
      <dl>
        <div><dt>Company</dt><dd>{ROUND.answer.name}<i aria-hidden="true" /></dd></div>
        <div><dt>Chart ends</dt><dd>{day}<i aria-hidden="true" /></dd></div>
      </dl>
      <ReplayChart bars={ROUND.bars} outcomeBars={ROUND.answer.outcomeBars} revealed={revealed} />
      <p className="auth-answer">Over the next 5 trading days it {ROUND.answer.returnPct >= 0 ? 'rose' : 'fell'} {Math.abs(ROUND.answer.returnPct).toFixed(1)}%.</p>
    </div>
  );
}
