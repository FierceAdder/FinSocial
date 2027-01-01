import axios from 'axios';
import useStore from '../store';
import { logoutAndGoLanding } from '../hooks/useLogout';

const apiBase = (import.meta.env.VITE_API_BASE || '/api').replace(/\/$/, '');

const apiClient = axios.create({
  baseURL: apiBase,
  headers: { 'Content-Type': 'application/json' },
  withCredentials: true,
  timeout: 75_000, // a sleeping server can take about a minute to answer
});

// Waking notice: shown when a signed-in or login request has had no answer after 4 seconds.
const SLOW_MS = 4000;
const AWAKE_MS = 10 * 60 * 1000; // the host sleeps after 15 idle minutes, so a recent answer means it is up
let lastAnswerAt = -Infinity;
const pending = new Set(); // in-flight requests that may show the notice
const awake = () => Date.now() - lastAnswerAt < AWAKE_MS;

const notice = document.createElement('div');
notice.className = 'wake-notice';
notice.setAttribute('role', 'status');
notice.setAttribute('aria-live', 'polite');
document.body.appendChild(notice); // empty until needed, so screen readers announce the text when it appears

function startSlowTimer(config) {
  if (config.url === '/health' || awake()) return;
  if (!config.headers.Authorization && !isAuthAttempt(config)) return;
  pending.add(config);
  config.slowTimer = setTimeout(() => {
    if (!awake()) notice.textContent = 'The server is waking up. This can take up to a minute.';
  }, SLOW_MS);
}

function settle(config, answered) {
  clearTimeout(config?.slowTimer);
  pending.delete(config);
  if (answered) lastAnswerAt = Date.now();
  if (answered || !pending.size) notice.textContent = '';
}

/** Fire and forget, so a sleeping server starts waking before the visitor signs in. */
export function wakeApi() {
  apiClient.get('/health').catch(() => {});
}

apiClient.interceptors.request.use((config) => {
  const token = useStore.getState().token;
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  startSlowTimer(config);
  return config;
});

const AUTH_ATTEMPT_PATHS = ['/auth/login', '/auth/register'];

function isAuthAttempt(config) {
  if (config?.skipAuthRedirect) return true;
  const url = config?.url || '';
  return AUTH_ATTEMPT_PATHS.some((path) => url.includes(path));
}

// Session expired on protected routes — not failed login/register
apiClient.interceptors.response.use(
  (response) => {
    settle(response.config, true);
    return response;
  },
  (error) => {
    // A gateway error comes from the proxy while the server is still down.
    settle(error.config, !!error.response && ![502, 503, 504].includes(error.response.status));
    if (error.response?.status === 401 && !isAuthAttempt(error.config)) {
      logoutAndGoLanding();
    }
    return Promise.reject(error);
  }
);

export default apiClient;
