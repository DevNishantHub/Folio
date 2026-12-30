import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronRight, Folder, Home, Loader2 } from 'lucide-react';
import { api } from '../services/api';
import { Modal } from './Modal';
import { useToast } from './Toast';

interface Crumb {
  id: string;
  name: string;
}

interface DriveFolderModalProps {
  open: boolean;
  onClose: () => void;
  onSelected?: () => void;
}

export function DriveFolderModal({ open, onClose, onSelected }: DriveFolderModalProps) {
  const [trail, setTrail] = useState<Crumb[]>([{ id: 'root', name: 'My Drive' }]);
  const current = trail[trail.length - 1];
  const queryClient = useQueryClient();
  const { notify } = useToast();

  const foldersQuery = useQuery({
    queryKey: ['drive', 'folders', current.id],
    queryFn: () => api.listDriveFolders(current.id),
    enabled: open,
  });

  const selectMutation = useMutation({
    mutationFn: () => api.selectDriveFolder(current.id, current.name),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['auth', 'me'] });
      notify(`Library folder set to "${current.name}".`);
      onSelected?.();
      onClose();
    },
    onError: (err) => {
      notify(err instanceof Error ? err.message : 'Failed to save folder.');
    },
  });

  const enterFolder = (id: string, name: string) => {
    setTrail((prev) => [...prev, { id, name }]);
  };

  const jumpTo = (index: number) => {
    setTrail((prev) => prev.slice(0, index + 1));
  };

  return (
    <Modal open={open} onClose={onClose} title="Select Google Drive Folder" maxWidthClass="max-w-lg">
      <div className="space-y-4">
        <p className="text-sm text-fg-secondary">
          Choose the folder containing your PDF books. Nested subfolders are synchronized automatically.
        </p>

        {/* Breadcrumb trail */}
        <nav className="flex items-center gap-1 overflow-x-auto no-scrollbar pb-1 border-b border-border text-xs">
          {trail.map((crumb, idx) => (
            <div key={crumb.id} className="flex items-center gap-1 shrink-0">
              {idx > 0 && <ChevronRight className="w-3 h-3 text-fg-muted" />}
              <button
                type="button"
                onClick={() => jumpTo(idx)}
                className={`inline-flex items-center gap-1 px-1.5 py-1 rounded-sm hover:bg-surface-muted ${
                  idx === trail.length - 1 ? 'text-fg font-medium' : 'text-fg-secondary'
                }`}
              >
                {idx === 0 && <Home className="w-3 h-3" strokeWidth={1.75} />}
                <span>{crumb.name}</span>
              </button>
            </div>
          ))}
        </nav>

        {/* Folder list */}
        <div className="min-h-[220px] max-h-[340px] overflow-y-auto border border-border divide-y divide-border">
          {foldersQuery.isLoading ? (
            <div className="flex items-center justify-center py-12 text-fg-secondary text-sm gap-2">
              <Loader2 className="w-4 h-4 animate-spin" />
              Loading folders...
            </div>
          ) : foldersQuery.isError ? (
            <div className="p-6 text-center text-sm text-fg-secondary space-y-3">
              <p>Could not load folders from Google Drive.</p>
              <button
                type="button"
                onClick={() => foldersQuery.refetch()}
                className="btn-secondary"
              >
                Retry
              </button>
            </div>
          ) : (foldersQuery.data?.folders ?? []).length === 0 ? (
            <div className="p-8 text-center text-sm text-fg-muted">
              No subfolders inside {current.name}. You can select this folder as your library.
            </div>
          ) : (
            foldersQuery.data!.folders.map((folder) => (
              <button
                key={folder.id}
                type="button"
                onClick={() => enterFolder(folder.id, folder.name)}
                className="w-full flex items-center justify-between gap-3 px-3.5 py-3 text-left text-sm hover:bg-surface-muted transition-colors min-h-[44px]"
              >
                <span className="flex items-center gap-2.5 min-w-0">
                  <Folder className="w-4 h-4 text-fg-secondary shrink-0" strokeWidth={1.75} />
                  <span className="truncate text-fg">{folder.name}</span>
                </span>
                <ChevronRight className="w-4 h-4 text-fg-muted shrink-0" />
              </button>
            ))
          )}
        </div>

        <div className="flex items-center justify-between gap-3 pt-2">
          <div className="text-xs text-fg-secondary truncate">
            Selected: <span className="text-fg font-medium">{current.name}</span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button type="button" onClick={onClose} className="btn-secondary">
              Cancel
            </button>
            <button
              type="button"
              onClick={() => selectMutation.mutate()}
              disabled={selectMutation.isPending}
              className="btn-primary"
            >
              {selectMutation.isPending ? 'Saving...' : 'Use This Folder'}
            </button>
          </div>
        </div>
      </div>
    </Modal>
  );
}
