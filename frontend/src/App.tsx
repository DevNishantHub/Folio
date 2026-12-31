import { Suspense, lazy } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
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
const ReaderPage = lazy(() =>
  import('./pages/ReaderPage').then((mod) => ({ default: mod.ReaderPage }))
);

function FullscreenLoader() {
  return (
    <div className="min-h-[100dvh] flex items-center justify-center bg-bg text-fg-secondary">
      <Loader2 className="w-5 h-5 animate-spin" strokeWidth={1.75} />
    </div>
  );
}

export function App() {
  const { user, isLoading, error, logout } = useAuth();
  const { theme, setTheme, cycleTheme, invertPdfInDark, toggleInvertPdf } = useTheme();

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

          <Route
            path="/"
            element={
              user ? (
                <AppShell theme={theme} onCycleTheme={cycleTheme}>
                  <LibraryPage user={user} />
                </AppShell>
              ) : (
                <Navigate to="/login" replace />
              )
            }
          />
          <Route
            path="/recent"
            element={
              user ? (
                <AppShell theme={theme} onCycleTheme={cycleTheme}>
                  <RecentPage />
                </AppShell>
              ) : (
                <Navigate to="/login" replace />
              )
            }
          />
          <Route
            path="/collections"
            element={
              user ? (
                <AppShell theme={theme} onCycleTheme={cycleTheme}>
                  <CollectionsPage />
                </AppShell>
              ) : (
                <Navigate to="/login" replace />
              )
            }
          />
          <Route
            path="/settings"
            element={
              user ? (
                <AppShell theme={theme} onCycleTheme={cycleTheme}>
                  <SettingsPage
                    user={user}
                    theme={theme}
                    onSetTheme={setTheme}
                    invertPdfInDark={invertPdfInDark}
                    onToggleInvertPdf={toggleInvertPdf}
                    onLogout={logout}
                  />
                </AppShell>
              ) : (
                <Navigate to="/login" replace />
              )
            }
          />
          <Route path="/privacy" element={<PrivacyPage />} />
          <Route path="/terms" element={<TermsPage />} />
          {[
            ['/stats', <StatsPage />] as const,
            ['/offline', <OfflinePage />] as const,
          ].map(([path, page]) => (
            <Route
              key={path}
              path={path}
              element={
                user ? (
                  <AppShell theme={theme} onCycleTheme={cycleTheme}>{page}</AppShell>
                ) : (
                  <Navigate to="/login" replace />
                )
              }
            />
          ))}
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </BrowserRouter>
    </ToastProvider>
  );
}

export default App;
