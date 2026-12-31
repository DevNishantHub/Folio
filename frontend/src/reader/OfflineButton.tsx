import { useEffect, useState } from 'react';
import { api } from '../services/api';
import { removeBook, savedBook } from '../lib/offline';
import { useToast } from '../components/Toast';
import type { Book } from '../types';

export function OfflineButton({ book }: { book: Book }) {
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const { notify } = useToast();
  useEffect(() => {
    void savedBook(book.id).then((b) => setSaved(Boolean(b)));
  }, [book.id]);
  if (!('caches' in window)) return null;

  const toggle = async () => {
    setBusy(true);
    try {
      if (saved) await removeBook(book.id);
      else await api.saveOffline(book);
      setSaved(!saved);
      notify(saved ? 'Offline copy removed' : 'Saved for offline reading');
    } catch {
      notify('Could not save this book. Check your connection and free space.');
    } finally {
      setBusy(false);
    }
  };
  return (
    <button type="button" onClick={toggle} disabled={busy} className="btn-secondary text-xs m-3 min-h-[40px] shrink-0">
      {busy ? 'Working...' : saved ? 'Remove offline copy' : 'Save for offline'}
    </button>
  );
}
