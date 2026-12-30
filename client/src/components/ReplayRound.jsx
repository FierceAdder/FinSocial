import { useEffect, useRef, useState } from 'react';
import ReplayChart from './ReplayChart';
import './replay.css';

const CALLS = [
  { direction: 'UP', label: 'Up', rule: 'rises more than 1.5%' },
  { direction: 'FLAT', label: 'Flat', rule: 'moves 1.5% or less' },
  { direction: 'DOWN', label: 'Down', rule: 'falls more than 1.5%' },
];
const NAME = { UP: 'Up', FLAT: 'Flat', DOWN: 'Down' };

function resultText({ returnPct, outcome, direction, correct }) {
  const abs = Math.abs(returnPct);
  // "rose 1.5%" would contradict Flat's "1.5% or less", so show the second decimal there.
  const size = `${abs.toFixed(abs.toFixed(1) === '1.5' ? 2 : 1)}%`;
  const moved = outcome === 'UP' ? `rose ${size}`
    : outcome === 'DOWN' ? `fell ${size}`
      : `stayed flat (${returnPct > 0 ? '+' : returnPct < 0 ? '-' : ''}${size})`;
  return correct
    ? { heading: `You called it: the price ${moved}`, sentence: `You said ${NAME[direction]}, and that is what happened.` }
    : {
      heading: `Not this one: the price ${moved}`,
      sentence: `You said ${NAME[direction]}; the answer was ${NAME[outcome]}. Five days is hard to call, and a miss here costs you nothing.`,
    };
}

function Crowd({ crowd, outcome }) {
  if (crowd.n < 5) {
    return (
      <p>
        {crowd.n === 1 ? 'You are the first person to play this chart.' : `${crowd.n} people have played this chart, including you.`}
        {' '}The split between Up, Flat and Down shows once 5 people have played.
      </p>
    );
  }
  return (
    <div>
      <p>What {crowd.n} players said</p>
      <ul className="replay-crowd">
        {CALLS.map(({ direction, label }) => {
          const share = crowd[direction.toLowerCase()] / crowd.n;
          return (
            <li key={direction} className={direction === outcome ? 'is-answer' : undefined}>
              <span>{label}</span>
              <span className="replay-track"><span style={{ transform: `scaleX(${share})` }} /></span>
              <span>{Math.round(share * 100)}%</span>
              {direction === outcome && <span className="replay-sr">, the answer</span>}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function Round({ round, onCall, reveal, onNext, busy, error, replaced, plate }) {
  const [choice, setChoice] = useState(null);
  const [reason, setReason] = useState('');
  const headingRef = useRef(null);
  const sectionRef = useRef(null);
  const questionRef = useRef(null);
  const onScreen = useRef(!window.IntersectionObserver);
  // A round that replaces another puts its call buttons where "Next chart" was just clicked.
  const settled = useRef(!replaced);
  const revealed = Boolean(reveal);
  const result = revealed ? resultText(reveal) : null;

  const call = (direction) => {
    if (busy || revealed) return;
    setChoice(direction);
    onCall({ direction, reason: reason.trim() || null });
  };

  useEffect(() => {
    const timer = setTimeout(() => { settled.current = true; }, 500);
    return () => clearTimeout(timer);
  }, []);

  // Keyboard clicks have detail 0, so only the pointer is held back.
  const click = (e, direction) => {
    if (e.detail > 1 || (e.detail === 1 && !settled.current)) return;
    call(direction);
  };

  // "Next chart" unmounts with the old round; without this, focus falls to the body.
  useEffect(() => {
    if (replaced) questionRef.current.focus();
  }, [replaced]);

  useEffect(() => {
    if (!window.IntersectionObserver) return undefined;
    const observer = new window.IntersectionObserver((entries) => {
      onScreen.current = entries.at(-1).isIntersecting;
    });
    observer.observe(sectionRef.current);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const onKey = (e) => {
      if (!onScreen.current) return;
      if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey || e.repeat) return;
      if (e.target.closest?.('input, textarea, select, [contenteditable]')) return;
      const picked = CALLS[['1', '2', '3'].indexOf(e.key)];
      if (picked) call(picked.direction);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  // Scroll only as far as needed to show the result and "Next chart", so the chart stays in view while its candles draw.
  useEffect(() => {
    if (!revealed) return;
    headingRef.current.focus({ preventScroll: true });
    const still = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    headingRef.current.closest('.replay-reveal').scrollIntoView?.({ block: 'nearest', behavior: still ? 'auto' : 'smooth' });
  }, [revealed]);

  return (
    <section className="replay" ref={sectionRef}>
      <header>
        <h2 ref={questionRef} tabIndex={-1}>What happens over the next 5 trading days?</h2>
        <p>
          {revealed
            ? <>This was a real Indian company&rsquo;s share price. Here is what happened next.</>
            : <>This is a real Indian company&rsquo;s share price, with the name and dates hidden.</>}
        </p>
      </header>

      {plate}

      <ReplayChart bars={round.bars} outcomeBars={reveal?.outcomeBars} revealed={revealed} />

      <p className="replay-sr" role="status" aria-live="polite">
        {result ? `${result.heading}. ${result.sentence}` : busy ? 'Sending your call' : ''}
      </p>

      {!revealed ? (
        <div>
          <label className="replay-reason">
            <span>Why do you think so? (optional)</span>
            <textarea
              rows={2}
              maxLength={280}
              value={reason}
              readOnly={busy}
              onChange={(e) => setReason(e.target.value)}
              placeholder="For example: it has been climbing for a month"
            />
          </label>
          <div className="replay-calls">
            {CALLS.map(({ direction, label, rule }, i) => (
              <button
                key={direction}
                type="button"
                className="replay-call"
                aria-pressed={choice === direction}
                aria-disabled={busy || undefined}
                aria-keyshortcuts={String(i + 1)}
                onClick={(e) => click(e, direction)}
              >
                <strong>{label}</strong>
                <span>{rule}</span>
              </button>
            ))}
          </div>
          {error ? (
            <div className="replay-error" role="alert">
              <span>{error}</span>
              {choice && (
                <button type="button" className="btn" disabled={busy} onClick={() => call(choice)}>
                  Try {NAME[choice]} again
                </button>
              )}
            </div>
          ) : (
            <p className="replay-hint">
              {busy ? 'Sending your call…' : <span className="replay-keys">You can also press 1, 2 or 3.</span>}
            </p>
          )}
        </div>
      ) : (
        <div className="replay-reveal">
          <div className="replay-result">
            <h3 ref={headingRef} tabIndex={-1}>{result.heading}</h3>
            <p>{result.sentence}</p>
          </div>
          <div className="replay-details">
            {/* A plate already shows the name on screen, so this copy is then for screen readers only. */}
            <div className={plate ? 'replay-sr' : undefined}>
              <p className="replay-name">
                {reveal.name} <span>{reveal.ticker.replace(/\.(NS|BO)$/, '')}, {reveal.sector}</span>
              </p>
              <p>
                The chart stopped on{' '}
                {new Date(reveal.cutDate).toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })}.
              </p>
            </div>
            {reason.trim() && (
              <div>
                <p>Your reason</p>
                <blockquote>{reason.trim()}</blockquote>
              </div>
            )}
            {reveal.crowd && <Crowd crowd={reveal.crowd} outcome={reveal.outcome} />}
            {reveal.model && (
              <p>
                Our computer model guessed {NAME[reveal.model.direction]}. It was {reveal.model.correct ? 'right' : 'wrong'}.
              </p>
            )}
            {onNext && <button
                type="button"
                className="btn btn-primary replay-next"
                aria-disabled={busy || undefined}
                onClick={() => { if (!busy) onNext(); }}
              >
                Next chart
              </button>}
          </div>
        </div>
      )}
    </section>
  );
}

// Keyed by round so the choice and reason never carry over to the next chart.
export default function ReplayRound(props) {
  const { id } = props.round;
  const [seen, setSeen] = useState({ id, replaced: false });
  if (seen.id !== id) setSeen({ id, replaced: true });
  return <Round key={id} {...props} replaced={seen.replaced} />;
}
