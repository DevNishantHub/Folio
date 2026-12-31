import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { listSaved } from '../lib/offline';
import type { Book } from '../types';

export function OfflinePage() {
  const [books, setBooks] = useState<Book[] | null>(null);
  useEffect(() => {
    void listSaved<Book>().then(setBooks);
  }, []);
  return (
    <div className="space-y-4 max-w-2xl">
      <h1 className="text-2xl font-semibold tracking-tight">Saved on this device</h1>
      {books?.length === 0 && (
        <p className="text-sm text-fg-secondary">
          Open a book, open its sidebar and choose Save for offline.
        </p>
      )}
      <ul className="divide-y divide-border">
        {books?.map((b) => (
          <li key={b.id} className="py-3 text-sm">
            <Link to={`/read/${b.id}`} className="hover:underline">{b.title}</Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
