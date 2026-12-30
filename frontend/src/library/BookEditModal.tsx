import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../services/api';
import { Modal } from '../components/Modal';
import { useToast } from '../components/Toast';
import type { Book } from '../types';

interface BookEditModalProps {
  book: Book | null;
  open: boolean;
  onClose: () => void;
}

export function BookEditModal({ book, open, onClose }: BookEditModalProps) {
  const [title, setTitle] = useState('');
  const [author, setAuthor] = useState('');
  const [subject, setSubject] = useState('');
  const [description, setDescription] = useState('');
  const [pageCount, setPageCount] = useState('');
  const [selectedCollections, setSelectedCollections] = useState<string[]>([]);

  const queryClient = useQueryClient();
  const { notify } = useToast();

  const detailQuery = useQuery({
    queryKey: ['book', book?.id],
    queryFn: () => api.getBook(book!.id),
    enabled: open && Boolean(book?.id),
  });

  const collectionsQuery = useQuery({
    queryKey: ['collections'],
    queryFn: api.listCollections,
    enabled: open,
  });

  useEffect(() => {
    const src = detailQuery.data ?? book;
    if (!src) return;
    setTitle(src.title);
    setAuthor(src.author);
    setSubject(src.subject);
    setDescription(src.description);
    setPageCount(src.pageCount > 0 ? String(src.pageCount) : '');
    setSelectedCollections(src.collectionIds ?? []);
  }, [book, detailQuery.data, open]);

  const saveMutation = useMutation({
    mutationFn: async () => {
      if (!book) return;
      const parsedPages = parseInt(pageCount, 10);
      await api.updateBook(book.id, {
        title: title.trim() || book.title,
        author: author.trim(),
        subject: subject.trim(),
        description: description.trim(),
        pageCount: Number.isFinite(parsedPages) && parsedPages >= 0 ? parsedPages : 0,
        markEdited: true,
      });
      await api.setBookCollections(book.id, selectedCollections);
    },
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['books'] }),
        queryClient.invalidateQueries({ queryKey: ['book', book?.id] }),
        queryClient.invalidateQueries({ queryKey: ['collections'] }),
      ]);
      notify('Book details saved.');
      onClose();
    },
    onError: (err) => {
      notify(err instanceof Error ? err.message : 'Failed to save book details.');
    },
  });

  const toggleCollection = (id: string) => {
    setSelectedCollections((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  return (
    <Modal open={open} onClose={onClose} title="Edit Book Details" maxWidthClass="max-w-lg">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          saveMutation.mutate();
        }}
        className="space-y-4"
      >
        <div>
          <label htmlFor="book-title" className="block text-xs font-medium text-fg-secondary mb-1.5">
            Title
          </label>
          <input
            id="book-title"
            className="input-field"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            required
          />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label htmlFor="book-author" className="block text-xs font-medium text-fg-secondary mb-1.5">
              Author
            </label>
            <input
              id="book-author"
              className="input-field"
              value={author}
              onChange={(e) => setAuthor(e.target.value)}
              placeholder="Unknown author"
            />
          </div>
          <div>
            <label htmlFor="book-pages" className="block text-xs font-medium text-fg-secondary mb-1.5">
              Page Count
            </label>
            <input
              id="book-pages"
              type="number"
              min={0}
              max={50000}
              className="input-field"
              value={pageCount}
              onChange={(e) => setPageCount(e.target.value)}
              placeholder="Auto-detected"
            />
          </div>
        </div>

        <div>
          <label htmlFor="book-subject" className="block text-xs font-medium text-fg-secondary mb-1.5">
            Subject / Category
          </label>
          <input
            id="book-subject"
            className="input-field"
            value={subject}
            onChange={(e) => setSubject(e.target.value)}
            placeholder="Optional"
          />
        </div>

        <div>
          <label htmlFor="book-description" className="block text-xs font-medium text-fg-secondary mb-1.5">
            Notes / Description
          </label>
          <textarea
            id="book-description"
            rows={3}
            className="input-field resize-y"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Optional summary or reading notes"
          />
        </div>

        {(collectionsQuery.data?.collections.length ?? 0) > 0 && (
          <div>
            <div className="text-xs font-medium text-fg-secondary mb-2">Collections</div>
            <div className="flex flex-wrap gap-2">
              {collectionsQuery.data!.collections.map((c) => {
                const active = selectedCollections.includes(c.id);
                return (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => toggleCollection(c.id)}
                    className={`px-3 py-1.5 text-xs border rounded-sm transition-colors ${
                      active
                        ? 'bg-btn-primary-bg text-btn-primary-fg border-btn-primary-bg'
                        : 'bg-transparent text-fg border-border hover:border-border-strong'
                    }`}
                  >
                    {c.name}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        <div className="flex items-center justify-end gap-2 pt-3 border-t border-border">
          <button type="button" onClick={onClose} className="btn-secondary">
            Cancel
          </button>
          <button type="submit" disabled={saveMutation.isPending} className="btn-primary">
            {saveMutation.isPending ? 'Saving...' : 'Save Changes'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
