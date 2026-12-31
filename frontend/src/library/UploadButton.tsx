import { useRef } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Upload } from 'lucide-react';
import { api, ApiError } from '../services/api';
import { useToast } from '../components/Toast';

export function UploadButton() {
  const input = useRef<HTMLInputElement>(null);
  const queryClient = useQueryClient();
  const { notify } = useToast();
  const upload = useMutation({
    // One at a time, so a failure names how far it got.
    mutationFn: async (files: File[]) => {
      for (const file of files) await api.uploadBook(file);
      return files.length;
    },
    onSuccess: (n) => notify(n === 1 ? 'Uploaded to Google Drive' : `Uploaded ${n} PDFs to Google Drive`),
    onError: (err) => {
      if (err instanceof ApiError && err.code === 'drive_write_required') {
        // Google asks for the extra permission, then returns to the app.
        void api.startGoogleLogin();
        return;
      }
      notify(err instanceof ApiError ? err.message : 'Upload failed. Check your connection.');
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: ['books'] }),
  });

  return (
    <>
      <input
        ref={input}
        type="file"
        accept="application/pdf,.pdf"
        multiple
        hidden
        onChange={(e) => {
          const files = Array.from(e.target.files ?? []);
          e.target.value = '';
          if (files.length) upload.mutate(files);
        }}
      />
      <button
        type="button"
        onClick={() => input.current?.click()}
        disabled={upload.isPending}
        className="btn-secondary text-xs px-3"
      >
        <Upload className="w-3.5 h-3.5" strokeWidth={1.75} />
        <span>{upload.isPending ? 'Uploading...' : 'Upload'}</span>
      </button>
    </>
  );
}
