import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Check, Circle } from 'lucide-react';
import apiClient from '../api/client';
import { APP_BASE } from '../constants/routes';

const STEPS = [
  { key: 'playedRound', title: 'Play a Blind Replay round', link: 'Play a round', to: `${APP_BASE}/replay` },
  { key: 'askedQuestion', title: 'Ask a question', link: "Ask in the Beginner's Lounge", to: `${APP_BASE}/tribe?room=beginners-lounge` },
  { key: 'placedTrade', title: 'Place a practice trade', link: 'Pick a share', to: `${APP_BASE}/stocks` },
];

/** `steps` is the answer of GET /auth/first-steps. */
export default function FirstSteps({ steps, onDismissed }) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  if (!steps || steps.dismissed !== false || STEPS.every((s) => steps[s.key])) return null;

  const dismiss = async () => {
    setBusy(true);
    setFailed(false);
    try {
      await apiClient.post('/auth/first-steps/dismiss');
      onDismissed();
    } catch {
      setFailed(true);
      setBusy(false);
    }
  };

  return (
    <section className="card first-steps" aria-labelledby="first-steps-heading">
      <div className="first-steps-head">
        <h2 id="first-steps-heading" className="dashboard-section-title">Your first steps</h2>
        <button type="button" className="btn btn-sm" onClick={dismiss} disabled={busy}>Hide these steps</button>
      </div>
      {failed && <p className="form-error" role="alert">We could not hide these steps. Try again.</p>}
      <ol>
        {STEPS.map((s) => (
          <li key={s.key} className={steps[s.key] ? 'done' : undefined}>
            {steps[s.key] ? <Check size={18} aria-hidden /> : <Circle size={18} aria-hidden />}
            <div>
              <strong>{s.title}</strong>
              {steps[s.key] ? <span>Done</span> : <Link to={s.to}>{s.link}</Link>}
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}
