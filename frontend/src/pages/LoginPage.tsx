import { Link, useSearchParams } from 'react-router-dom';
import { BookOpen, HardDrive, ShieldCheck } from 'lucide-react';
import { Logo } from '../components/Logo';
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

const FEATURES = [
  { icon: HardDrive, title: 'Streamed from Drive', text: 'Pages load as you read. Your PDFs are never stored on the server.' },
  { icon: BookOpen, title: 'Read your way', text: 'Single page, two pages or continuous scroll, with bookmarks and notes.' },
  { icon: ShieldCheck, title: 'Private and encrypted', text: 'Your Google tokens are encrypted and never reach the browser.' },
];

/** Decorative open book: shows what reading looks like without a screenshot. */
function BookPreview() {
  const page = (widths: string[], number: number) => (
    <div className="flex-1 flex flex-col gap-2.5 px-6 py-7">
      {widths.map((w, i) => (
        <span key={i} className={`h-1.5 rounded-full ${i === 0 && number === 24 ? 'bg-fg' : 'bg-border'} ${w}`} />
      ))}
      <span className="mt-auto self-center text-[11px] text-fg-muted tabular-nums">{number}</span>
    </div>
  );
  return (
    <div className="hidden lg:block" aria-hidden="true">
      <div className="relative flex aspect-[4/3] bg-surface border border-border">
        {page(['w-1/2 mb-3', 'w-full', 'w-11/12', 'w-full', 'w-10/12', 'w-full', 'w-7/12', 'w-full mt-3', 'w-11/12', 'w-9/12'], 24)}
        <div className="w-px bg-border" />
        {page(['w-full', 'w-10/12', 'w-full', 'w-11/12', 'w-6/12', 'w-full mt-3', 'w-full', 'w-9/12', 'w-11/12', 'w-8/12'], 25)}
        {/* Ribbon bookmark */}
        <span className="absolute -top-px right-8 h-14 w-4 bg-fg [clip-path:polygon(0_0,100%_0,100%_100%,50%_82%,0_100%)]" />
      </div>
      <div className="mt-6 h-[2px] bg-surface-muted">
        <div className="h-full w-2/5 bg-fg" />
      </div>
    </div>
  );
}

export function LoginPage({ authError = null }: { authError?: string | null }) {
  const [params] = useSearchParams();
  const errCode = params.get('error');
  const errMessage = errCode
    ? ERROR_MESSAGES[errCode] ?? 'Authentication failed. Please try again.'
    : authError
      ? `Unable to reach the server to verify your session (${authError}). Check VITE_API_BASE_URL and CORS settings.`
      : null;

  return (
    <div className="min-h-[100dvh] bg-bg text-fg flex flex-col">
      {/* Outer wrappers carry the safe-area inset so it does not override the padding. */}
      <div className="pt-safe border-b border-border">
        <header className="max-w-6xl w-full mx-auto px-5 sm:px-8 h-16 flex items-center justify-between">
          <span className="inline-flex items-center gap-2.5 text-lg font-semibold tracking-tight">
            <Logo size={26} />
            <span>Folio</span>
          </span>
          <span className="text-sm text-fg-muted">Personal cloud reader</span>
        </header>
      </div>

      <main className="flex-1 max-w-6xl w-full mx-auto px-5 sm:px-8 py-12 flex flex-col justify-center gap-16">
        <div className="grid lg:grid-cols-[1.1fr_1fr] gap-16 items-center">
          <div>
            <h1 className="text-4xl sm:text-5xl lg:text-6xl font-semibold tracking-tight leading-[1.08] text-balance">
              Your PDF library, read like a book.
            </h1>
            <p className="mt-6 max-w-lg text-base sm:text-lg text-fg-secondary leading-relaxed">
              Connect a Google Drive folder, then pick up where you left off on any device.
            </p>

            {errMessage && (
              <div role="alert" className="mt-6 max-w-lg border border-border-strong bg-surface px-4 py-3 text-sm">
                {errMessage}
              </div>
            )}

            <button
              type="button"
              onClick={() => void api.startGoogleLogin('/')}
              className="btn-primary mt-8 w-full sm:w-auto px-8 py-3.5 text-base"
            >
              Continue with Google
            </button>
            <p className="mt-3 text-sm text-fg-muted">
              Read-only access. Your files are never changed or deleted.
            </p>
          </div>

          <BookPreview />
        </div>

        <ul className="grid sm:grid-cols-3 gap-8 border-t border-border pt-10">
          {FEATURES.map(({ icon: Icon, title, text }) => (
            <li key={title} className="flex gap-4">
              <Icon className="w-5 h-5 shrink-0 mt-0.5" strokeWidth={1.6} />
              <div>
                <h2 className="text-sm font-medium">{title}</h2>
                <p className="mt-1 text-sm text-fg-secondary leading-relaxed">{text}</p>
              </div>
            </li>
          ))}
        </ul>
      </main>

      <div className="pb-safe">
        <footer className="max-w-6xl w-full mx-auto px-5 sm:px-8 py-5 flex flex-wrap items-center justify-between gap-3 text-xs text-fg-muted">
          <span>Self-hosted, monochrome edition</span>
          <div className="flex items-center gap-5">
            <Link to="/privacy" className="hover:text-fg underline underline-offset-2">
              Privacy Policy
            </Link>
            <Link to="/terms" className="hover:text-fg underline underline-offset-2">
              Terms of Service
            </Link>
          </div>
        </footer>
      </div>
    </div>
  );
}
