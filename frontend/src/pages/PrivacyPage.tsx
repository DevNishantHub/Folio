import { Link } from 'react-router-dom';
import { Logo } from '../components/Logo';

const LAST_UPDATED = 'December 31, 2026';

const SECTIONS: { title: string; body: string[]; list?: string[] }[] = [
  {
    title: '1. Overview',
    body: [
      'Folio is a personal cloud PDF book reader that connects to your Google Drive so you can browse, stream, read, and annotate your own PDF books across devices. This Privacy Policy explains what information Folio accesses, stores, and how you can delete it.',
    ],
  },
  {
    title: '2. Google Account Data & Permissions',
    body: [
      'When you sign in with Google, Folio requests only the permissions required to operate your library:',
    ],
    list: [
      'Basic profile (openid, email, profile): used to identify your account and display your name, email address, and avatar.',
      'Google Drive read-only (drive.readonly): used to browse your Drive folders so you can pick a library folder, read metadata for PDF files inside it, and stream PDF pages on demand as you read.',
      'Google Drive app-created files (drive.file): used solely when you choose to upload a PDF through Folio into your selected library folder.',
    ],
  },
  {
    title: '3. Information Stored on the Server',
    body: [
      'To keep your library and reading state synchronized across devices, Folio stores the following in its PostgreSQL database:',
    ],
    list: [
      'Your Google account profile (name, email address, and avatar URL).',
      'Encrypted Google OAuth access and refresh tokens (encrypted at rest using AES-256-GCM; never exposed to the browser).',
      'Book metadata (Google Drive file IDs, file names, titles, authors, subjects, page counts, folder paths, and compact cover thumbnails).',
      'Your reading state (current page, reading percentage, reading history, bookmarks, notes, highlights, and collections).',
    ],
  },
  {
    title: '4. PDF File Handling',
    body: [
      'Folio streams PDF byte ranges directly from Google Drive to your browser while you read. Your PDF files are not permanently copied or stored on Folio servers.',
    ],
  },
  {
    title: '5. Information Stored on Your Device',
    body: [
      'Folio stores your session credentials and reader preferences (such as theme, layout, and per-book rotation) in your browser. If you explicitly save a book for offline reading, that PDF stays locally on your device until you remove it or sign out.',
    ],
  },
  {
    title: '6. How We Use Google User Data (Limited Use)',
    body: [
      'Folio uses Google user data strictly to provide and maintain the reading features you request. We do not sell your data, show advertisements, share data with data brokers, or use your data to train generalized AI or machine-learning models.',
      'Folio’s use and transfer to any other app of information received from Google APIs will adhere to the Google API Services User Data Policy, including the Limited Use requirements.',
    ],
  },
  {
    title: '7. Data Sharing & Infrastructure',
    body: [
      'Folio runs on cloud hosting infrastructure (such as Render) to serve the web application, API, and database. If the operator enables server error monitoring, technical crash diagnostics may be sent to that monitoring service without selling or advertising your data.',
    ],
  },
  {
    title: '8. Security',
    body: [
      'All connections between your browser, Folio, and Google APIs use HTTPS. OAuth tokens are encrypted at rest with AES-256-GCM, sessions are stored as SHA-256 hashes in PostgreSQL, and state-changing requests are protected against CSRF.',
    ],
  },
  {
    title: '9. Account Deletion & Revoking Access',
    body: [
      'You can permanently delete your Folio account at any time from Settings → Delete account. This removes your account, tokens, book metadata, reading progress, bookmarks, notes, highlights, and collections from Folio and revokes Folio’s Google access. Your PDF files in Google Drive are not deleted.',
      'You can also revoke access directly from your Google Account permissions page at myaccount.google.com/permissions.',
    ],
  },
  {
    title: '10. Changes & Contact',
    body: [
      'This Privacy Policy may be updated as Folio evolves; updates will be reflected by the date above. For privacy questions or data requests regarding the hosted app, please open an issue at github.com/DevNishantHub/Folio.',
    ],
  },
];

export function PrivacyPage() {
  return (
    <div className="min-h-[100dvh] bg-bg text-fg flex flex-col">
      <div className="pt-safe border-b border-border">
        <header className="max-w-3xl w-full mx-auto px-5 sm:px-8 h-14 flex items-center justify-between gap-4">
          <Link to="/" className="inline-flex items-center gap-2 text-base font-semibold tracking-tight text-fg">
            <Logo size={22} />
            <span>Folio</span>
          </Link>
          <nav className="flex items-center gap-5 text-xs text-fg-secondary" aria-label="Legal navigation">
            <Link to="/privacy" className="text-fg font-medium">
              Privacy
            </Link>
            <Link to="/terms" className="hover:text-fg transition-colors">
              Terms
            </Link>
          </nav>
        </header>
      </div>

      <main className="flex-1 max-w-3xl w-full mx-auto px-5 sm:px-8 py-10 sm:py-14 space-y-8">
        <div className="space-y-2 border-b border-border pb-6">
          <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-fg">
            Privacy Policy
          </h1>
          <p className="text-xs text-fg-muted">Last updated: {LAST_UPDATED}</p>
        </div>

        <div className="space-y-7">
          {SECTIONS.map((section) => (
            <section key={section.title} className="space-y-2.5">
              <h2 className="text-sm font-semibold text-fg">{section.title}</h2>
              {section.body.map((paragraph, i) => (
                <p key={i} className="text-sm text-fg-secondary leading-relaxed">
                  {paragraph}
                </p>
              ))}
              {section.list && (
                <ul className="list-disc pl-5 space-y-1.5 text-sm text-fg-secondary leading-relaxed">
                  {section.list.map((item) => (
                    <li key={item}>{item}</li>
                  ))}
                </ul>
              )}
            </section>
          ))}
        </div>

        <div className="pt-6 border-t border-border">
          <Link to="/" className="text-sm text-fg underline underline-offset-4 hover:opacity-75">
            ← Back to Folio
          </Link>
        </div>
      </main>

      <div className="pb-safe border-t border-border">
        <footer className="max-w-3xl w-full mx-auto px-5 sm:px-8 py-5 flex flex-wrap items-center justify-between gap-3 text-xs text-fg-muted">
          <span>Folio — Personal Cloud Book Reader</span>
          <a
            href="https://github.com/DevNishantHub/Folio"
            target="_blank"
            rel="noreferrer"
            className="hover:text-fg underline underline-offset-2"
          >
            GitHub
          </a>
        </footer>
      </div>
    </div>
  );
}
