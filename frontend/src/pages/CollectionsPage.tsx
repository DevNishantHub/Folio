import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Pencil, Plus, Trash2 } from 'lucide-react';
import { api } from '../services/api';
import { Modal } from '../components/Modal';
import { useToast } from '../components/Toast';
import type { Collection } from '../types';

export function CollectionsPage() {
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<Collection | null>(null);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');

  const queryClient = useQueryClient();
  const { notify } = useToast();

  const collectionsQuery = useQuery({
    queryKey: ['collections'],
    queryFn: api.listCollections,
  });

  const saveMutation = useMutation({
    mutationFn: async () => {
      if (editing) {
        return api.updateCollection(editing.id, { name: name.trim(), description: description.trim() });
      }
      return api.createCollection(name.trim(), description.trim());
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['collections'] });
      notify(editing ? 'Collection updated.' : 'Collection created.');
      closeModal();
    },
    onError: (err) => {
      notify(err instanceof Error ? err.message : 'Failed to save collection.');
    },
  });

  const deleteMutation = useMutation({
    mutationFn: api.deleteCollection,
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['collections'] });
      notify('Collection deleted.');
    },
    onError: (err) => {
      notify(err instanceof Error ? err.message : 'Failed to delete collection.');
    },
  });

  const openCreate = () => {
    setEditing(null);
    setName('');
    setDescription('');
    setModalOpen(true);
  };

  const openEdit = (c: Collection) => {
    setEditing(c);
    setName(c.name);
    setDescription(c.description);
    setModalOpen(true);
  };

  const closeModal = () => {
    setModalOpen(false);
    setEditing(null);
  };

  const collections = collectionsQuery.data?.collections ?? [];

  return (
    <div className="space-y-6 max-w-3xl">
      <div className="flex items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-fg">Collections</h1>
          <p className="text-xs text-fg-secondary mt-1">Organize your library into custom shelves.</p>
        </div>
        <button type="button" onClick={openCreate} className="btn-primary text-xs px-3.5">
          <Plus className="w-3.5 h-3.5" strokeWidth={2} />
          New Collection
        </button>
      </div>

      {collectionsQuery.isLoading ? (
        <div className="space-y-2">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="h-16 skeleton" />
          ))}
        </div>
      ) : collections.length === 0 ? (
        <div className="border border-border py-14 px-6 text-center space-y-3">
          <p className="text-sm text-fg-secondary">
            No collections yet. Create a shelf to group books by topic or reading list.
          </p>
          <button type="button" onClick={openCreate} className="btn-secondary">
            Create First Collection
          </button>
        </div>
      ) : (
        <div className="border-t border-border divide-y divide-border">
          {collections.map((c) => (
            <div key={c.id} className="flex items-center justify-between gap-4 py-4">
              <div className="min-w-0">
                <div className="flex items-baseline gap-2">
                  <h2 className="text-sm font-medium text-fg truncate">{c.name}</h2>
                  <span className="text-xs text-fg-muted tabular-nums">
                    {c.bookCount} {c.bookCount === 1 ? 'book' : 'books'}
                  </span>
                </div>
                {c.description && (
                  <p className="text-xs text-fg-secondary mt-0.5 line-clamp-2">{c.description}</p>
                )}
              </div>
              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={() => openEdit(c)}
                  className="btn-icon"
                  aria-label={`Edit ${c.name}`}
                >
                  <Pencil className="w-4 h-4" strokeWidth={1.6} />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (window.confirm(`Delete collection "${c.name}"? Books themselves are not deleted.`)) {
                      deleteMutation.mutate(c.id);
                    }
                  }}
                  className="btn-icon"
                  aria-label={`Delete ${c.name}`}
                >
                  <Trash2 className="w-4 h-4" strokeWidth={1.6} />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      <Modal
        open={modalOpen}
        onClose={closeModal}
        title={editing ? 'Edit Collection' : 'New Collection'}
        maxWidthClass="max-w-md"
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!name.trim()) return;
            saveMutation.mutate();
          }}
          className="space-y-4"
        >
          <div>
            <label htmlFor="col-name" className="block text-xs font-medium text-fg-secondary mb-1.5">
              Name
            </label>
            <input
              id="col-name"
              className="input-field"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Philosophy, To Read, Engineering"
              required
            />
          </div>
          <div>
            <label htmlFor="col-desc" className="block text-xs font-medium text-fg-secondary mb-1.5">
              Description
            </label>
            <textarea
              id="col-desc"
              rows={3}
              className="input-field"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Optional description"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={closeModal} className="btn-secondary">
              Cancel
            </button>
            <button type="submit" disabled={saveMutation.isPending} className="btn-primary">
              {saveMutation.isPending ? 'Saving...' : 'Save'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
