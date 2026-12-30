import { useState } from 'react';
import { Link, useNavigate, Navigate } from 'react-router-dom';
import { Eye, EyeOff } from 'lucide-react';
import useStore from '../store';
import apiClient from '../api/client';
import { APP_BASE } from '../constants/routes';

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
    <div className="auth-page fade-in" id="authPage">
      <div className="auth-container">
        <Link to="/" className="auth-back-link">← Back to home</Link>
        <Link to="/" className="auth-brand auth-brand-link">
          <svg viewBox="0 0 28 28" fill="none" width="28" height="28">
            <rect width="28" height="28" rx="6" fill="#111"/>
            <path d="M7 20V12l5-4v12M16 20V8l5-4v16" stroke="#fff" strokeWidth="2" strokeLinecap="round"/>
          </svg>
          <span>FinSocial</span>
        </Link>
        <p className="auth-tagline">Community-driven investing. Collective intelligence as a feature.</p>
        
        <div className="auth-card">
          <div className="auth-tabs">
            <button 
              className={`auth-tab ${tab === 'login' ? 'active' : ''}`} 
              onClick={() => { setTab('login'); setError(null); setShowPassword(false); }}
            >
              Sign In
            </button>
            <button 
              className={`auth-tab ${tab === 'register' ? 'active' : ''}`} 
              onClick={() => { setTab('register'); setError(null); setShowPassword(false); }}
            >
              Create Account
            </button>
          </div>

          {error && !error.field && (
            <div role="alert" style={{
              padding: '10px 14px', margin: '0 24px', borderRadius: '8px',
              background: '#fef2f2', color: '#dc2626', fontSize: '.85rem',
              border: '1px solid #fecaca'
            }}>
              {error.message}
            </div>
          )}

          <form className="auth-form" onSubmit={handleSubmit}>
            {tab === 'register' && (
              <div className="auth-form-row">
                <div className="form-group">
                  <label className="form-label" htmlFor="auth-firstName">First Name</label>
                  <input {...fieldProps('firstName')} className="form-input" type="text" placeholder="Ashmit" required
                    value={firstName} onChange={(e) => setFirstName(e.target.value)} />
                  {fieldError('firstName')}
                </div>
                <div className="form-group">
                  <label className="form-label" htmlFor="auth-lastName">Last Name</label>
                  <input {...fieldProps('lastName')} className="form-input" type="text" placeholder="K." required
                    value={lastName} onChange={(e) => setLastName(e.target.value)} />
                  {fieldError('lastName')}
                </div>
              </div>
            )}
            
            <div className="form-group">
              <label className="form-label" htmlFor="auth-email">Email</label>
              <input {...fieldProps('email')} className="form-input" type="email" placeholder="you@example.com" required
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
              <div className="form-group">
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

          <div className="auth-security">
            <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2">
              <rect x="3" y="11" width="18" height="11" rx="2"/>
              <path d="M7 11V7a5 5 0 0 1 10 0v4"/>
            </svg>
            <span>Secure sign-in · traffic encrypted in transit</span>
          </div>
        </div>
      </div>
    </div>
  );
};

export default Auth;
