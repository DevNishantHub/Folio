CREATE TABLE IF NOT EXISTS highlights (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    book_id UUID NOT NULL REFERENCES books(id) ON DELETE CASCADE,
    page_number INTEGER NOT NULL CHECK (page_number >= 1),
    rects JSONB NOT NULL,
    selected_text TEXT NOT NULL,
    note TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_highlights_user_book ON highlights(user_id, book_id, page_number);

CREATE TABLE IF NOT EXISTS sync_state (
    user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    root_folder_id TEXT NOT NULL,
    page_token TEXT NOT NULL,
    folders JSONB NOT NULL,
    full_synced_at TIMESTAMPTZ NOT NULL
);
