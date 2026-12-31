import { Link } from 'react-router-dom';
import { Logo } from '../components/Logo';

const LAST_UPDATED = 'December 31, 2026';

const SECTIONS: { title: string; body: string[]; list?: string[] }[] = [
  {
    title: '1. Acceptance of Terms',
    body: [
      'By accessing or using Folio (“the Service”), you agree to be bound by these Terms of Service. If you do not agree to these terms, please do not use the Service.',
    ],
  },
  {
    title: '2. Description of the Service',
    body: [
      'Folio is a web-based personal PDF book reader that connects to your Google Drive account to organize, stream, read, and annotate PDF files stored in a folder you choose.',
    ],
  },
  {
    title: '3. Google Account & Permissions',
    body: [
      'To use Folio, you must sign in with a valid Google account and grant the requested Google Drive permissions. You are responsible for maintaining the security of your Google account and may revoke Folio’s access at any time through Settings → Delete account or your Google Account permissions page.',
    ],
  },
  {
    title: '4. Your Content & Intellectual Property',
    body: [
      'You retain all ownership and rights to the PDF files in your Google Drive and any bookmarks, notes, highlights, or collections you create in Folio. You agree to only read, sync, or upload PDF files that you own or are legally authorized to access.',
    ],
  },
  {
    title: '5. Acceptable Use',
    body: ['You agree not to:'],
    list: [
      'Use Folio for any unlawful purpose or to violate copyright or intellectual property laws.',
      'Attempt to bypass authentication, probe vulnerabilities, disrupt the service, or interfere with other users.',
      'Abuse Google Drive API quotas or automated requests through the Service.',
    ],
  },
  {
    title: '6. Offline Copies & Backups',
    body: [
      'Folio does not serve as a backup service for your files. Your Google Drive remains the primary storage location for your PDFs. Optional offline copies saved in your browser may be cleared by your browser, device storage limits, or signing out.',
    ],
  },
  {
    title: '7. Service Availability & No Warranty',
    body: [
      'Folio is provided free of charge on an “as is” and “as available” basis without warranties of any kind, express or implied. The Service may be modified, suspended, or discontinued at any time without prior notice, including due to hosting limits or changes to third-party APIs such as Google Drive.',
    ],
  },
  {
    title: '8. Limitation of Liability',
    body: [
      'To the fullest extent permitted by applicable law, the developer and operator of Folio shall not be liable for any indirect, incidental, consequential, or special damages, including loss of data, reading progress, or interruption of access, arising from your use of the Service.',
    ],
  },
  {
    title: '9. Account Termination',
    body: [
      'You may stop using Folio and delete your stored account data at any time from Settings → Delete account. Access may also be suspended or terminated for abuse or violation of these terms.',
    ],
  },
  {
    title: '10. Changes to Terms & Contact',
    body: [
      'These Terms of Service may be updated periodically. Continued use of Folio after changes are posted constitutes acceptance of the updated terms. Questions or feedback can be submitted via github.com/DevNishantHub/Folio.',
    ],
  },
];

export function TermsPage() {
  return (
    <div className="min-h-[100dvh] bg-bg text-fg flex flex-col">
      <div className="pt-safe border-b border-border">
        <header className="max-w-3xl w-full mx-auto px-5 sm:px-8 h-14 flex items-center justify-between gap-4">
          <Link to="/" className="inline-flex items-center gap-2 text-base font-semibold tracking-tight text-fg">
            <Logo size={22} />
            <span>Folio</span>
          </Link>
          <nav className="flex items-center gap-5 text-xs text-fg-secondary" aria-label="Legal navigation">
            <Link to="/privacy" className="hover:text-fg transition-colors">
              Privacy
            </Link>
            <Link to="/terms" className="text-fg font-medium">
              Terms
            </Link>
          </nav>
        </header>
      </div>

      <main className="flex-1 max-w-3xl w-full mx-auto px-5 sm:px-8 py-10 sm:py-14 space-y-8">
        <div className="space-y-2 border-b border-border pb-6">
          <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-fg">
            Terms of Service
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
