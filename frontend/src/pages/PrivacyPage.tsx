import { Link } from 'react-router-dom';

const sections = [
  ['What Folio reads', 'Folio can read your Google Drive. It reads folder names, to let you pick a library folder, and the PDF files inside that folder. It can also add PDFs you upload, but cannot change or delete your other files.'],
  ['What Folio stores', 'Your Google profile (name, email, picture), encrypted Google access tokens, book details and cover thumbnails, reading progress and history, bookmarks, notes, highlights and collections. PDF files are streamed from Drive and are not stored on the server.'],
  ['On your device', 'Folio keeps your sign-in and preferences in your browser. Books you save for offline reading stay there until you remove them or sign out.'],
  ['Sharing', 'Your data is not sold or used for advertising. Server error reports may be sent to a monitoring service chosen by the operator.'],
  ['Google user data', 'Use of information received from Google APIs follows the Google API Services User Data Policy, including the Limited Use requirements.'],
  ['Deleting your data', 'Settings has a Delete account button. It removes your records from Folio and revokes its Google access. Files in your Drive are not changed.'],
];

export function PrivacyPage() {
  return (
    <main className="max-w-2xl mx-auto px-4 py-8 space-y-5 text-fg">
      <Link to="/" className="text-sm underline">Back to Folio</Link>
      <h1 className="text-2xl font-semibold tracking-tight">Privacy</h1>
      {sections.map(([title, text]) => (
        <section key={title} className="space-y-1">
          <h2 className="text-sm font-semibold">{title}</h2>
          <p className="text-sm text-fg-secondary leading-relaxed">{text}</p>
        </section>
      ))}
    </main>
  );
}
