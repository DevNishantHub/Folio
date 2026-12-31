import { useSearchParams } from 'react-router-dom';
import { BookOpen, HardDrive, ShieldCheck } from 'lucide-react';
import { api } from '../services/api';

const ERROR_MESSAGES: Record<string, string> = {
  access_denied: 'Google sign-in was cancelled. Please try again to connect your library.',
  invalid_state: 'Sign-in session expired. Please try again.',
  invalid_callback: 'Invalid authentication response received from Google.',
  token_exchange_failed: 'Could not complete sign-in with Google. Please verify server OAuth settings.',
  userinfo_failed: 'Could not retrieve your Google account profile.',
  account_save_failed: 'Could not save your Google connection. Please try again.',
  session_failed: 'Could not create your session. Please try again.',
};

export function LoginPage({ authError = null }: { authError?: string | null }) {
  const [params] = useSearchParams();
  const errCode = params.get('error');
  const errMessage = errCode
    ? ERROR_MESSAGES[errCode] ?? 'Authentication failed. Please try again.'
    : authError
      ? `Unable to reach the server to verify your session (${authError}). Check VITE_API_BASE_URL and CORS settings.`
      : null;

  return (
    <div className="min-h-[100dvh] bg-bg text-fg flex flex-col justify-between px-5 py-8 sm:px-8 pt-safe pb-safe">
      <header className="max-w-3xl w-full mx-auto flex items-center justify-between">
        <span className="text-base font-semibold tracking-tight">Folio</span>
        <span className="text-xs text-fg-muted uppercase tracking-widest">Personal Cloud Reader</span>
      </header>

      <main className="max-w-xl w-full mx-auto my-auto py-12">
        <h1 className="text-3xl sm:text-4xl font-semibold tracking-tight leading-[1.15] text-fg">
          Your PDF library, read like a book.
        </h1>
        <p className="mt-4 text-sm sm:text-base text-fg-secondary leading-relaxed">
          Connect your Google Drive folder to browse, stream, annotate, and resume your books across
          every device — with no ads, no clutter, and no color distractions.
        </p>

        {errMessage && (
          <div className="mt-6 border border-border-strong bg-surface px-4 py-3 text-sm text-fg">
            {errMessage}
          </div>
        )}

        <div className="mt-8">
          <button
            type="button"
            onClick={() => void api.startGoogleLogin('/')}
            className="btn-primary w-full sm:w-auto px-6 py-3 text-sm"
          >
            Continue with Google
          </button>
          <p className="mt-3 text-xs text-fg-muted">
            Requests read-only access to Google Drive so your books are never modified or deleted.
          </p>
        </div>

        <div className="mt-12 pt-8 border-t border-border grid grid-cols-1 sm:grid-cols-3 gap-6 text-xs text-fg-secondary">
          <div className="space-y-1.5">
            <HardDrive className="w-4 h-4 text-fg" strokeWidth={1.6} />
            <div className="font-medium text-fg">Streamed from Drive</div>
            <p className="leading-relaxed">HTTP Range requests load pages on demand without storing PDFs on the server.</p>
          </div>
          <div className="space-y-1.5">
            <BookOpen className="w-4 h-4 text-fg" strokeWidth={1.6} />
            <div className="font-medium text-fg">Distraction-free</div>
            <p className="leading-relaxed">Single, two-page, and continuous layouts with synced progress, bookmarks, and notes.</p>
          </div>
          <div className="space-y-1.5">
            <ShieldCheck className="w-4 h-4 text-fg" strokeWidth={1.6} />
            <div className="font-medium text-fg">Private & Encrypted</div>
            <p className="leading-relaxed">OAuth tokens are encrypted at rest and never exposed to the browser.</p>
          </div>
        </div>
      </main>

      <footer className="max-w-3xl w-full mx-auto text-xs text-fg-muted">
        Self-hosted · Monochrome Edition
      </footer>
    </div>
  );
}
