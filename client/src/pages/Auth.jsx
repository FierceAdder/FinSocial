import { useState } from 'react';
import { Link, useNavigate, Navigate } from 'react-router-dom';
import { Eye, EyeOff } from 'lucide-react';
import useStore from '../store';
import apiClient from '../api/client';
import { APP_BASE } from '../constants/routes';
import AuthChart from '../components/AuthChart';
import Logo from '../components/Logo';
import ThemeToggle from '../components/ThemeToggle';
import './auth.css';

const Auth = () => {
  // The landing page's sign-up buttons link to /auth?tab=register.
  const [tab, setTab] = useState(() => (new URLSearchParams(window.location.search).get('tab') === 'register' ? 'register' : 'login'));
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState(null); // { message, field? }
  const navigate = useNavigate();
  const setAuth = useStore(state => state.setAuth);
  const isAuthenticated = useStore((state) => state.isAuthenticated);

  // Form state
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [experienceLevel, setExperienceLevel] = useState('beginner');
  const [showPassword, setShowPassword] = useState(false);

  const [arrivedSignedIn] = useState(isAuthenticated);
  // Only a new account starts with a Blind Replay round.
  const destination = tab === 'register' && !arrivedSignedIn ? `${APP_BASE}/replay` : APP_BASE;

  // Signing in re-renders this page, so this redirect and navigate() below must agree.
  if (isAuthenticated) return <Navigate to={destination} replace />;

  // Ties a field to its hint and to the server's error for it.
  const fieldProps = (name, hintId) => ({
    id: `auth-${name}`,
    'aria-invalid': error?.field === name || undefined,
    'aria-describedby': [hintId, error?.field === name && `auth-${name}-error`].filter(Boolean).join(' ') || undefined,
  });

  const fieldError = (name) => error?.field === name && (
    <p id={`auth-${name}-error`} className="form-error" role="alert">{error.message}</p>
  );

  const handleSubmit = async (e) => {
    e.preventDefault();
    setIsLoading(true);
    setError(null);

    try {
      const endpoint = tab === 'login' ? '/auth/login' : '/auth/register';
      const payload = tab === 'login'
        ? { email, password }
        : { email, password, firstName, lastName, experienceLevel };

      const response = await apiClient.post(endpoint, payload, { skipAuthRedirect: true });
      const { token, user } = response.data;
      setAuth(user, token);
      navigate(destination);
    } catch (err) {
      const msg = err.response?.data?.error || 'Something went wrong. Is the backend running?';
      setError({ message: msg, field: err.response?.data?.field });
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="auth-page" id="authPage">
      <div className="auth-show">
        <p>Guess first. Then find out.</p>
        <AuthChart />
      </div>
      <div className="auth-side">
        <div className="auth-bar">
          <Link to="/" className="auth-brand"><Logo /><span>FinSocial</span></Link>
          <ThemeToggle />
        </div>

        <main className="auth-box">
          <h1>{tab === 'login' ? 'Welcome back' : 'Start with ₹10,00,000'}</h1>
          <p className="auth-lead">
            {tab === 'login'
              ? 'Your charts, trades and rooms are where you left them.'
              : 'It is pretend money, for practising with real Indian share prices from 31 days ago.'}
          </p>
          <div className="auth-tabs" data-tab={tab}>
            {[['login', 'Sign In'], ['register', 'Create Account']].map(([id, label]) => (
              <button
                key={id} type="button" className={`auth-tab ${tab === id ? 'active' : ''}`} aria-pressed={tab === id}
                onClick={() => { setTab(id); setError(null); setShowPassword(false); }}
              >
                {label}
              </button>
            ))}
          </div>

          {error && !error.field && <div role="alert" className="auth-alert">{error.message}</div>}

          <form className="auth-form" onSubmit={handleSubmit}>
            {tab === 'register' && (
              <div className="auth-form-row auth-extra">
                <div className="form-group">
                  <label className="form-label" htmlFor="auth-firstName">First Name</label>
                  <input {...fieldProps('firstName')} autoComplete="given-name" className="form-input" type="text" placeholder="Ashmit" required
                    value={firstName} onChange={(e) => setFirstName(e.target.value)} />
                  {fieldError('firstName')}
                </div>
                <div className="form-group">
                  <label className="form-label" htmlFor="auth-lastName">Last Name</label>
                  <input {...fieldProps('lastName')} autoComplete="family-name" className="form-input" type="text" placeholder="K." required
                    value={lastName} onChange={(e) => setLastName(e.target.value)} />
                  {fieldError('lastName')}
                </div>
              </div>
            )}
            
            <div className="form-group">
              <label className="form-label" htmlFor="auth-email">Email</label>
              <input {...fieldProps('email')} autoComplete="email" className="form-input" type="email" placeholder="you@example.com" required
                value={email} onChange={(e) => setEmail(e.target.value)} />
              {fieldError('email')}
            </div>
            
            <div className="form-group">
              <label className="form-label" htmlFor="auth-password">Password</label>
              <div className="auth-password-wrap">
                <input
                  {...fieldProps('password', tab === 'register' ? 'auth-password-hint' : undefined)}
                  className="form-input auth-password-input"
                  type={showPassword ? 'text' : 'password'}
                  placeholder={tab === 'login' ? '••••••••' : 'Min. 8 characters'}
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  autoComplete={tab === 'login' ? 'current-password' : 'new-password'}
                />
                <button
                  type="button"
                  className="auth-password-toggle"
                  onClick={() => setShowPassword((v) => !v)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  aria-pressed={showPassword}
                >
                  {showPassword ? <EyeOff size={18} aria-hidden /> : <Eye size={18} aria-hidden />}
                </button>
              </div>
              {tab === 'register' && <p id="auth-password-hint" className="form-hint">At least 8 characters.</p>}
              {fieldError('password')}
            </div>

            {tab === 'register' && (
              <div className="form-group auth-extra">
                <label className="form-label" htmlFor="auth-experienceLevel">Experience Level</label>
                <select {...fieldProps('experienceLevel')} className="form-input" value={experienceLevel} onChange={(e) => setExperienceLevel(e.target.value)}>
                  <option value="beginner">Beginner: Just getting started</option>
                  <option value="intermediate">Intermediate: Some experience</option>
                  <option value="advanced">Advanced: Experienced trader</option>
                </select>
                {fieldError('experienceLevel')}
              </div>
            )}

            <button className="btn btn-primary auth-submit" type="submit" disabled={isLoading}>
              {isLoading ? (tab === 'login' ? 'Signing in...' : 'Creating account...') : (tab === 'login' ? 'Sign In' : 'Create Account')}
            </button>
          </form>

          <p className="auth-foot">Simulated trading only. Nothing here is investment advice.</p>
        </main>
      </div>
    </div>
  );
};

export default Auth;
