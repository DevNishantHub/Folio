import { Suspense, lazy, useEffect, useState } from 'react';
import { BrowserRouter, Navigate, Outlet, Route, Routes } from 'react-router-dom';
import { Loader2 } from 'lucide-react';
import { useAuth } from './hooks/useAuth';
import { useTheme } from './hooks/useTheme';
import { AppShell } from './components/AppShell';
import { ToastProvider } from './components/Toast';
import { LoginPage } from './pages/LoginPage';
import { AuthCallbackPage } from './pages/AuthCallbackPage';
import { LibraryPage } from './pages/LibraryPage';
import { RecentPage } from './pages/RecentPage';
import { CollectionsPage } from './pages/CollectionsPage';
import { StatsPage } from './pages/StatsPage';
import { OfflinePage } from './pages/OfflinePage';
import { PrivacyPage } from './pages/PrivacyPage';
import { TermsPage } from './pages/TermsPage';
import { SettingsPage } from './pages/SettingsPage';

// Code-split PDF.js reader so it never bloats the initial library bundle.
const loadReader = () => import('./pages/ReaderPage');
const ReaderPage = lazy(() => loadReader().then((mod) => ({ default: mod.ReaderPage })));

function FullscreenLoader() {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const id = window.setTimeout(() => setSlow(true), 3000);
    return () => window.clearTimeout(id);
  }, []);
  return (
    <div className="min-h-[100dvh] flex flex-col gap-3 items-center justify-center bg-bg text-fg-secondary">
      <Loader2 className="w-5 h-5 animate-spin" strokeWidth={1.75} />
      {slow && <p className="text-xs" role="status">Server is waking up. This can take a minute.</p>}
    </div>
  );
}

export function App() {
  const { user, isLoading, error, logout } = useAuth();
  const { theme, setTheme, cycleTheme, invertPdfInDark, toggleInvertPdf } = useTheme();

  // Fetch the reader code while idle so opening a book doesn't wait for it.
  const signedIn = Boolean(user);
  useEffect(() => {
    if (!signedIn) return;
    const id = window.setTimeout(() => void loadReader().catch(() => undefined), 2000);
    return () => window.clearTimeout(id);
  }, [signedIn]);

  if (isLoading) {
    return <FullscreenLoader />;
  }

  return (
    <ToastProvider>
      <BrowserRouter>
        <Routes>
          <Route
            path="/login"
            element={user ? <Navigate to="/" replace /> : <LoginPage authError={error instanceof Error ? error.message : null} />}
          />
          <Route path="/auth/callback" element={<AuthCallbackPage />} />

          <Route
            path="/read/:bookId"
            element={
              user ? (
                <Suspense fallback={<FullscreenLoader />}>
                  <ReaderPage
                    theme={theme}
                    onSetTheme={setTheme}
                    invertPdfInDark={invertPdfInDark}
                    onToggleInvertPdf={toggleInvertPdf}
                  />
                </Suspense>
              ) : (
                <Navigate to="/login" replace />
              )
            }
          />

          {/* One shared shell, so the header and tab bar stay mounted between pages. */}
          <Route
            element={
              user ? (
                <AppShell theme={theme} onCycleTheme={cycleTheme}>
                  <Outlet />
                </AppShell>
              ) : (
                <Navigate to="/login" replace />
              )
            }
          >
            <Route path="/" element={user && <LibraryPage user={user} />} />
            <Route path="/recent" element={<RecentPage />} />
            <Route path="/collections" element={<CollectionsPage />} />
            <Route path="/stats" element={<StatsPage />} />
            <Route path="/offline" element={<OfflinePage />} />
            <Route
              path="/settings"
              element={
                user && (
                  <SettingsPage
                    user={user}
                    theme={theme}
                    onSetTheme={setTheme}
                    invertPdfInDark={invertPdfInDark}
                    onToggleInvertPdf={toggleInvertPdf}
                    onLogout={logout}
                  />
                )
              }
            />
          </Route>
          <Route path="/privacy" element={<PrivacyPage />} />
          <Route path="/terms" element={<TermsPage />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </BrowserRouter>
    </ToastProvider>
  );
}

export default App;
