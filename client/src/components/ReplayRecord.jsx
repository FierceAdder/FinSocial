import Term from './Term';
import './replay.css';

const percent = (v) => `${Math.round(v * 100)}%`;

export default function ReplayRecord({ record }) {
  const { n, correct, hitRate, baseline, low, high } = record;
  const left = 20 - n;
  return (
    <section className="replay-record">
      <h3>Your record</h3>
      {hitRate === null ? (
        <p>
          {n === 0 ? 'No calls yet.' : `You have made ${n} ${n === 1 ? 'call' : 'calls'}.`}{' '}
          {left} more {left === 1 ? 'call' : 'calls'} until your score shows.
        </p>
      ) : (
        <>
          <p><strong>Right {correct} of {n} times ({percent(hitRate)}).</strong></p>
          <p>Allowing for luck, your true rate is likely between {percent(low)} and {percent(high)}.</p>
          <p>
            <Term id="baseline">Baseline</Term>: always giving the most common answer on these same charts would have scored{' '}
            {percent(baseline)}.{' '}
            {low > baseline ? 'Your whole range is above that.'
              : high < baseline ? 'Your whole range is below that so far.'
                : 'That is inside your range, so we cannot yet tell you apart from it.'}
          </p>
        </>
      )}
    </section>
  );
}
