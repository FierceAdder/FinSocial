import { useEffect, lazy, Suspense } from 'react';
import { BrowserRouter, Routes, Route, Navigate, useLocation } from 'react-router-dom';
import useStore from './store';
import { disconnectSocket } from './hooks/socketState';
import LoadBoundary from './components/LoadBoundary';
// Not lazy: it is what a first visit sees, and a second round trip costs that visit its fast paint.
import Landing from './pages/Landing';
import { APP_BASE } from './constants/routes';

const Auth = lazy(() => import('./pages/Auth'));
const Layout = lazy(() => import('./components/Layout'));
const Home = lazy(() => import('./pages/Home'));
const Stocks = lazy(() => import('./pages/Stocks'));
const Portfolio = lazy(() => import('./pages/Portfolio'));
const Forum = lazy(() => import('./pages/Forum'));
const ForumDetail = lazy(() => import('./pages/ForumDetail'));
const Tribe = lazy(() => import('./pages/Tribe'));
const Hindsight = lazy(() => import('./pages/Hindsight'));
const Signals = lazy(() => import('./pages/Signals'));
const Replay = lazy(() => import('./pages/Replay'));
const Profile = lazy(() => import('./pages/Profile'));

const ProtectedRoute = ({ children }) => {
  const isAuthenticated = useStore((state) => state.isAuthenticated);
  return isAuthenticated ? children : <Navigate to="/" replace />;
};

// A new route clears the error screen, so Back works.
function RouteBoundary({ children }) {
  return <LoadBoundary resetKey={useLocation().pathname}>{children}</LoadBoundary>;
}

function App() {
  const isAuthenticated = useStore((s) => s.isAuthenticated);
  const setUnreadCount = useStore((s) => s.setUnreadCount);

  useEffect(() => {
    if (isAuthenticated) {
      const { token, setUser } = useStore.getState();
      import('./api/client').then(({ default: api }) => {
        api.get('/notifications/unread-count')
          .then((r) => setUnreadCount(r.data.count || 0))
          .catch(() => {});
        // The stored user goes stale (the Mentor badge changes), so read it again. The token stays.
        api.get('/auth/me')
          .then((r) => {
            const { user, token: now } = useStore.getState();
            if (now === token && r.data?.id) setUser({ ...user, ...r.data });
          })
          .catch(() => {});
      }).catch(() => {});
    } else {
      disconnectSocket();
    }
  }, [isAuthenticated, setUnreadCount]);

  return (
    <BrowserRouter>
      <RouteBoundary>
        <Suspense fallback={<div role="status" style={{ padding: 48, color: 'var(--text2)', textAlign: 'center' }}>Loading…</div>}>
          <Routes>
            <Route path="/" element={<Landing />} />
            <Route path="/auth" element={<Auth />} />

            <Route
              path={APP_BASE}
              element={(
                <ProtectedRoute>
                  <Layout />
                </ProtectedRoute>
              )}
            >
              <Route index element={<Home />} />
              <Route path="replay" element={<Replay />} />
              <Route path="stocks" element={<Stocks />} />
              <Route path="portfolio" element={<Portfolio />} />
              <Route path="forum" element={<Forum />} />
              <Route path="forum/:id" element={<ForumDetail />} />
              <Route path="tribe" element={<Tribe />} />
              <Route path="hindsight" element={<Hindsight />} />
              <Route path="signals" element={<Signals />} />
              <Route path="time-machine" element={<Navigate to="hindsight" replace />} />
              <Route path="profile/:userId" element={<Profile />} />
            </Route>

            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </Suspense>
      </RouteBoundary>
    </BrowserRouter>
  );
}

export default App;
