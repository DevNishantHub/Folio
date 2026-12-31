import { useCallback } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../services/api';
import { useToast } from '../components/Toast';

/** Bookmarks and notes for one book. */
export function useAnnotations(bookId: string | undefined, currentPage: number) {
  const queryClient = useQueryClient();
  const { notify } = useToast();

  const bookmarksQuery = useQuery({
    queryKey: ['bookmarks', bookId],
    queryFn: () => api.listBookmarks(bookId!),
    enabled: Boolean(bookId),
  });
  const notesQuery = useQuery({
    queryKey: ['notes', bookId],
    queryFn: () => api.listNotes(bookId!),
    enabled: Boolean(bookId),
  });

  const bookmarks = bookmarksQuery.data?.bookmarks ?? [];
  const notes = notesQuery.data?.notes ?? [];
  const currentBookmark = bookmarks.find((bm) => bm.pageNumber === currentPage) ?? null;

  const addBookmarkMutation = useMutation({
    mutationFn: (label: string) => api.createBookmark(bookId!, currentPage, label),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['bookmarks', bookId] });
      notify(`Bookmarked page ${currentPage}`);
    },
  });

  const deleteBookmarkMutation = useMutation({
    mutationFn: api.deleteBookmark,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['bookmarks', bookId] });
      notify('Bookmark removed');
    },
  });

  const addNoteMutation = useMutation({
    mutationFn: (content: string) => api.createNote(bookId!, currentPage, content),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['notes', bookId] });
      notify('Note saved');
    },
  });

  const updateNoteMutation = useMutation({
    mutationFn: ({ id, content }: { id: string; content: string }) => api.updateNote(id, content),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['notes', bookId] });
      notify('Note updated');
    },
  });

  const deleteNoteMutation = useMutation({
    mutationFn: api.deleteNote,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['notes', bookId] });
      notify('Note deleted');
    },
  });

  const toggleBookmark = useCallback(() => {
    if (currentBookmark) {
      deleteBookmarkMutation.mutate(currentBookmark.id);
    } else {
      addBookmarkMutation.mutate(`Page ${currentPage}`);
    }
  }, [currentBookmark, currentPage, addBookmarkMutation, deleteBookmarkMutation]);

  return {
    bookmarks,
    notes,
    currentBookmark,
    toggleBookmark,
    addBookmarkMutation,
    deleteBookmarkMutation,
    addNoteMutation,
    updateNoteMutation,
    deleteNoteMutation,
  };
}
