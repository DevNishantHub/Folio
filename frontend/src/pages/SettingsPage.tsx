import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { FolderOpen, LogOut, RefreshCw } from 'lucide-react';
import { api } from '../services/api';
import { DriveFolderModal } from '../components/DriveFolderModal';
import { useToast } from '../components/Toast';
import { formatRelativeTime } from '../lib/format';
import type { ThemeMode, UserProfile } from '../types';

interface SettingsPageProps {
  user: UserProfile;
  theme: ThemeMode;
  onSetTheme: (theme: ThemeMode) => void;
  invertPdfInDark: boolean;
  onToggleInvertPdf: () => void;
  onLogout: () => Promise<void>;
}

export function SettingsPage({
  user,
  theme,
  onSetTheme,
  invertPdfInDark,
  onToggleInvertPdf,
  onLogout,
}: SettingsPageProps) {
  const [folderModalOpen, setFolderModalOpen] = useState(false);
  const queryClient = useQueryClient();
  const { notify } = useToast();
  const [confirmDelete, setConfirmDelete] = useState(false);

  const syncMutation = useMutation({
    mutationFn: api.syncBooks,
    onSuccess: async (res) => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['books'] }),
        queryClient.invalidateQueries({ queryKey: ['auth', 'me'] }),
      ]);
      notify(`Synced ${res.totalFound} books.`);
    },
    onError: (err) => {
      notify(err instanceof Error ? err.message : 'Sync failed.');
    },
  });

  const themes: { id: ThemeMode; label: string; desc: string }[] = [
    { id: 'light', label: 'Light', desc: 'Crisp white background, black text.' },
    { id: 'comfort', label: 'Comfort', desc: 'Neutral off-white reading surface.' },
    { id: 'dark', label: 'Dark', desc: 'Near-black background for low light.' },
  ];

  return (
    <div className="space-y-10 max-w-2xl">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-fg">Settings</h1>
        <p className="text-xs text-fg-secondary mt-1">Account, Google Drive library, and reading appearance.</p>
      </div>

      {/* Appearance */}
      <section className="space-y-4">
        <h2 className="text-xs uppercase tracking-widest text-fg-muted">Appearance</h2>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
          {themes.map((t) => {
            const active = theme === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => onSetTheme(t.id)}
                className={`text-left border p-3.5 rounded-sm transition-colors ${
                  active ? 'border-border-strong bg-surface-muted' : 'border-border hover:border-fg-muted'
                }`}
              >
                <div className="text-sm font-medium text-fg">{t.label}</div>
                <div className="text-xs text-fg-secondary mt-1 leading-snug">{t.desc}</div>
              </button>
            );
          })}
        </div>

        <div className="flex items-center justify-between gap-4 border border-border px-4 py-3.5 rounded-sm">
          <div className="min-w-0">
            <div id="invert-pdf-label" className="text-sm text-fg">
              Invert PDF pages in dark theme
            </div>
            <div className="text-xs text-fg-secondary mt-0.5">
              Applies grayscale inversion to PDF pages when using Dark theme.
            </div>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={invertPdfInDark}
            aria-labelledby="invert-pdf-label"
            onClick={onToggleInvertPdf}
            className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition-colors ${
              invertPdfInDark
                ? 'bg-btn-primary-bg border-btn-primary-bg'
                : 'bg-surface-muted border-border-strong/30'
            }`}
          >
            <span
              className={`inline-block h-4 w-4 rounded-full transition-transform ${
                invertPdfInDark
                  ? 'translate-x-6 bg-btn-primary-fg'
                  : 'translate-x-1 bg-fg'
              }`}
            />
          </button>
        </div>
      </section>

      {/* Google Drive */}
      <section className="space-y-4 pt-6 border-t border-border">
        <h2 className="text-xs uppercase tracking-widest text-fg-muted">Google Drive</h2>
        <div className="border border-border divide-y divide-border">
          <div className="px-4 py-3 flex items-center justify-between gap-4 text-sm">
            <span className="text-fg-secondary">Connected account</span>
            <span className="text-fg truncate">{user.googleEmail || user.email}</span>
          </div>
          <div className="px-4 py-3 flex items-center justify-between gap-4 text-sm">
            <span className="text-fg-secondary">Library folder</span>
            <span className="text-fg truncate">{user.rootFolderName || 'Not selected'}</span>
          </div>
          <div className="px-4 py-3 flex items-center justify-between gap-4 text-sm">
            <span className="text-fg-secondary">Last synced</span>
            <span className="text-fg">{formatRelativeTime(user.lastSyncedAt)}</span>
          </div>
        </div>

        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={() => setFolderModalOpen(true)} className="btn-secondary">
            <FolderOpen className="w-4 h-4" strokeWidth={1.75} />
            Change Folder
          </button>
          <button
            type="button"
            onClick={() => syncMutation.mutate()}
            disabled={!user.rootFolderId || syncMutation.isPending}
            className="btn-secondary"
          >
            <RefreshCw className={`w-4 h-4 ${syncMutation.isPending ? 'animate-spin' : ''}`} strokeWidth={1.75} />
            {syncMutation.isPending ? 'Syncing...' : 'Sync Library'}
          </button>
          <button type="button" onClick={() => void api.startGoogleLogin('/settings')} className="btn-secondary">
            Reconnect Google
          </button>
        </div>
      </section>

      {/* Account */}
      <section className="space-y-4 pt-6 border-t border-border">
        <h2 className="text-xs uppercase tracking-widest text-fg-muted">Account</h2>
        <div className="flex items-center justify-between gap-4 border border-border px-4 py-3">
          <div className="min-w-0">
            <div className="text-sm font-medium text-fg truncate">{user.displayName || user.email}</div>
            <div className="text-xs text-fg-secondary truncate">{user.email}</div>
          </div>
          <button type="button" onClick={onLogout} className="btn-secondary shrink-0">
            <LogOut className="w-4 h-4" strokeWidth={1.75} />
            Sign Out
          </button>
        </div>
      </section>

      <section className="space-y-3 pt-6 border-t border-border">
        <div className="flex flex-wrap gap-4 text-sm underline">
          <Link to="/stats">Reading stats</Link>
          <Link to="/offline">Saved books</Link>
          <Link to="/privacy">Privacy</Link>
        </div>
        {confirmDelete ? (
          <div className="border border-border p-4 space-y-3">
            <p className="text-sm">
              This permanently deletes your notes, highlights, progress and collections. Your Drive files stay.
            </p>
            <div className="flex gap-2">
              <button
                type="button"
                className="btn-primary"
                onClick={() =>
                  api
                    .deleteAccount()
                    .then(() => window.location.assign('/login'))
                    .catch(() => notify('Could not delete the account. Try again.'))
                }
              >
                Delete permanently
              </button>
              <button type="button" className="btn-secondary" onClick={() => setConfirmDelete(false)}>
                Cancel
              </button>
            </div>
          </div>
        ) : (
          <button type="button" className="btn-secondary" onClick={() => setConfirmDelete(true)}>
            Delete account
          </button>
        )}
      </section>

      <DriveFolderModal
        open={folderModalOpen}
        onClose={() => setFolderModalOpen(false)}
        onSelected={() => syncMutation.mutate()}
      />
    </div>
  );
}
