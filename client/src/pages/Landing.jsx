import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import useStore from '../store';
import { APP_BASE } from '../constants/routes';
import { MODEL_TEST } from '../constants/landingFacts';
import ReplayRound from '../components/ReplayRound';
import Logo from '../components/Logo';
import ThemeToggle from '../components/ThemeToggle';
import rounds from '../data/demoRounds.json';
import './landing.css';

const SIGN_UP = '/auth?tab=register';
const pct = (share) => `${(share * 100).toFixed(1)}%`;
const day = (iso) => new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

function Cta({ isAuthenticated, className = '' }) {
  return (
    <Link to={isAuthenticated ? APP_BASE : SIGN_UP} className={`btn btn-primary lp-btn ${className}`}>
      {isAuthenticated ? 'Open the app' : 'Create free account'}
    </Link>
  );
}

// The name and date sit under black bars until the call, then the bars pull away.
function Plate({ answer, revealed }) {
  const cell = (value) => (
    revealed
      ? <strong>{value}<i className="lp-bar lp-bar-off" aria-hidden="true" /></strong>
      : <strong><span className="replay-sr">Hidden until you call</span><i className="lp-bar lp-bar-on" aria-hidden="true" /></strong>
  );
  return (
    <dl className="lp-plate">
      <div><dt>Company</dt><dd>{cell(answer.name)}</dd></div>
      <div><dt>Chart ends</dt><dd>{cell(day(answer.cutDate))}</dd></div>
    </dl>
  );
}

function Game({ isAuthenticated }) {
  const [index, setIndex] = useState(0);
  const [call, setCall] = useState(null);
  const { id, horizon, bars, answer } = rounds[index];
  const last = index === rounds.length - 1;
  const { model, ...facts } = answer;
  const reveal = call && {
    ...facts,
    direction: call,
    correct: call === facts.outcome,
    crowd: null,
    model: model && { direction: model, correct: model === facts.outcome },
  };

  return (
    <div className="lp-game">
      <ReplayRound
        round={{ id, horizon, bars }}
        reveal={reveal}
        onCall={({ direction }) => setCall(direction)}
        onNext={last ? undefined : () => { setIndex(index + 1); setCall(null); }}
        plate={<Plate answer={answer} revealed={Boolean(call)} />}
      />
      {call && last && (
        <div className="lp-done">
          <p>That was the last of the {rounds.length} practice charts.</p>
          <Cta isAuthenticated={isAuthenticated} />
        </div>
      )}
      <p className="lp-count">Practice chart {index + 1} of {rounds.length}</p>
    </div>
  );
}

// 100 calls as 100 squares: what always saying the most common answer gets, then what the model adds.
function HundredCalls() {
  // One square is one point, so the last square of each share is only partly filled.
  const common = Number((MODEL_TEST.commonAnswerRight * 100).toFixed(1));
  const model = Number((MODEL_TEST.modelRight * 100).toFixed(1));
  const filled = (share, n) => `${Math.min(Math.max(share - n, 0), 1) * 100}%`;
  return (
    <figure className="lp-hundred">
      <div
        className="lp-squares"
        role="img"
        aria-label={`Out of 100 calls, always giving the most common answer is right about ${common}. Our model is right about ${model}.`}
      >
        {Array.from({ length: 100 }, (_, n) => (
          <span
            key={n}
            style={{ '--n': n, '--common': filled(common, n), '--model': filled(model, n) }}
            className={n < model ? 'is-filled' : undefined}
          />
        ))}
      </div>
      <figcaption>
        <p><span className="lp-key is-common" aria-hidden="true" />Always guessing the most common answer: right {pct(MODEL_TEST.commonAnswerRight)} of the time.</p>
        <p><span className="lp-key is-model" aria-hidden="true" />Our computer model: right {pct(MODEL_TEST.modelRight)}. The {(model - common).toFixed(1)} squares it adds are its whole advantage.</p>
        <p className="lp-note">
          Tested on {MODEL_TEST.calls.toLocaleString('en-IN')} predictions from {MODEL_TEST.firstYear} to {MODEL_TEST.lastYear}, on data the model had not seen.
        </p>
      </figcaption>
    </figure>
  );
}

export default function Landing() {
  const isAuthenticated = useStore((s) => s.isAuthenticated);
  // Loaded on demand: the first paint needs no HTTP client.
  useEffect(() => { import('../api/client').then((api) => api.wakeApi()); }, []);

  return (
    <div className="lp">
      <a className="lp-skip" href="#lp-main">Skip to the practice chart</a>
      <header className="lp-top">
        <div className="lp-header lp-wrap">
        <Link to="/" className="lp-logo" translate="no">
          <Logo />
          FinSocial
        </Link>
        <nav aria-label="Account">
          <ThemeToggle />
          {isAuthenticated ? (
            <Link to={APP_BASE} className="lp-textlink">Open the app</Link>
          ) : (
            <>
              <Link to="/auth" className="lp-textlink">Sign in</Link>
              <Link to={SIGN_UP} className="btn btn-primary lp-btn lp-header-signup">Sign up</Link>
            </>
          )}
        </nav>
        </div>
      </header>

      <main id="lp-main" tabIndex={-1}>
        <section className="lp-hero lp-wrap" aria-labelledby="lp-title">
          <div className="lp-intro">
            <h1 id="lp-title">Guess what a real share did next.</h1>
            <p className="lp-wide">
              The name and dates are hidden. Call it up, flat or down, and find out.
              FinSocial is practice investing in Indian shares, with pretend money.
            </p>
            <p className="lp-phone">Practise investing in Indian shares with pretend money.</p>
            <Cta isAuthenticated={isAuthenticated} className="lp-hero-cta" />
          </div>
          <Game isAuthenticated={isAuthenticated} />
        </section>

        <div className="lp-band-wrap is-tinted">
        <section className="lp-section lp-wrap" aria-labelledby="lp-learn">
          <h2 id="lp-learn">What one reveal teaches you</h2>
          <p className="lp-lead">A share that moves a little has not really gone anywhere. In five days, that happens often.</p>
          <figure className="lp-band">
            <div className="lp-band-track" aria-hidden="true">
              <span className="is-down">Down</span>
              <span className="is-flat">Flat</span>
              <span className="is-up">Up</span>
              <span className="lp-marker"><i /></span>
            </div>
            <div className="lp-band-scale" aria-hidden="true">
              <span>-1.5%</span>
              <span>+1.5%</span>
            </div>
            <figcaption>A price that rose 1.2% still counts as flat. Only a move of more than 1.5% is up or down.</figcaption>
          </figure>
          <div className="lp-two">
            <div>
              <h3>Your reason meets the result</h3>
              <p>When you play in the app, write why before you call. Then you can see if the reason held up, which teaches more than the guess does.</p>
            </div>
            <div>
              <h3>The name comes last</h3>
              <p>You judge the chart before you know the company, so nothing you have heard about it can lean on you.</p>
            </div>
          </div>
        </section>
        </div>

        <div className="lp-band-wrap">
        <section className="lp-section lp-wrap lp-split" aria-labelledby="lp-ask">
          <div>
            <h2 id="lp-ask">Ask the basic question</h2>
            <p className="lp-lead">Ask any question in the Beginner&rsquo;s Lounge. If nobody has replied within 2&nbsp;minutes, FinBot, an automated helper, answers.</p>
            <p>You can also post your trades and reasons under a pseudonym, and join topic rooms called Tribes.</p>
          </div>
          <figure className="lp-chat">
            <figcaption>An example conversation, written by us</figcaption>
            <div className="msg-row lp-ask">
              <span className="msg-sender">A beginner</span>
              <p className="msg-bubble">I have never bought a share. What would I actually be buying?</p>
            </div>
            <div className="msg-row msg-bot">
              <span className="msg-sender">FinBot, automated helper, after 2 minutes with no reply</span>
              <p className="msg-bubble">A small piece of a company. Its price is what people will pay for that piece today. It can go up or down, and you can lose money.</p>
            </div>
            <div className="msg-row">
              <span className="msg-sender">Another member</span>
              <p className="msg-bubble">Try a few trades with the pretend money first. That is what it is there for.</p>
            </div>
          </figure>
        </section>
        </div>

        <div className="lp-band-wrap is-tinted">
        <section className="lp-section lp-wrap" aria-labelledby="lp-scores">
          <h2 id="lp-scores">Scores that do not flatter you</h2>
          <p className="lp-lead">
            Being right 40% of the time can sound bad, or good. It means nothing until you compare it with the laziest strategy there is: give the same answer every time.
          </p>
          <HundredCalls />
          <ol className="lp-ruler">
            <li><strong>Calls 1 to 19</strong>No percentage yet. A few lucky guesses prove nothing.</li>
            <li><strong>From call 20</strong>Your score appears, always beside what the most common answer would have scored.</li>
            <li><strong>From call 100</strong>Beat it by more than luck could explain and you can earn a Mentor badge.</li>
          </ol>
        </section>
        </div>

        <section className="lp-join" aria-labelledby="lp-join">
          <div className="lp-wrap">
            <h2 id="lp-join">Practise with ₹10,00,000 that is not real.</h2>
            <p>Learn what buying and selling feels like before any of your own money is involved. Prices run 31 days behind on purpose, because this is for learning.</p>
            <Cta isAuthenticated={isAuthenticated} />
          </div>
        </section>
      </main>

      <footer className="lp-footer lp-wrap">
        <p>Simulated trading with pretend money. Prices are 31 days behind. Nothing here is investment advice.</p>
        {isAuthenticated ? <Link to={APP_BASE}>Open the app</Link> : <Link to="/auth">Sign in</Link>}
      </footer>
    </div>
  );
}
