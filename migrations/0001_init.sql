CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS albums (
  id TEXT PRIMARY KEY,
  slug TEXT UNIQUE NOT NULL,
  title TEXT NOT NULL,
  client_name TEXT NOT NULL DEFAULT '',
  shoot_date TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  drive_folder_id TEXT NOT NULL,
  drive_folder_url TEXT NOT NULL,
  include_subfolders INTEGER NOT NULL DEFAULT 0,
  cover_photo_id TEXT,
  pin_code TEXT NOT NULL DEFAULT '',
  allow_download INTEGER NOT NULL DEFAULT 1,
  max_favorites INTEGER,
  is_locked INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'open',
  submitted_at TEXT,
  submitted_by TEXT NOT NULL DEFAULT '',
  client_message TEXT NOT NULL DEFAULT '',
  last_synced_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS photos (
  id TEXT PRIMARY KEY,
  album_id TEXT NOT NULL REFERENCES albums(id) ON DELETE CASCADE,
  drive_file_id TEXT NOT NULL,
  source_type TEXT NOT NULL DEFAULT 'gdrive',
  custom_url TEXT,
  name TEXT NOT NULL,
  subfolder TEXT NOT NULL DEFAULT '',
  mime_type TEXT NOT NULL DEFAULT 'image/jpeg',
  size_bytes INTEGER NOT NULL DEFAULT 0,
  width INTEGER NOT NULL DEFAULT 0,
  height INTEGER NOT NULL DEFAULT 0,
  taken_at TEXT,
  sort_order INTEGER NOT NULL DEFAULT 0,
  is_favorite INTEGER NOT NULL DEFAULT 0,
  favorited_at TEXT,
  retouch_note TEXT NOT NULL DEFAULT '',
  note_updated_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(album_id, drive_file_id)
);

CREATE TABLE IF NOT EXISTS submissions (
  id TEXT PRIMARY KEY,
  album_id TEXT NOT NULL REFERENCES albums(id) ON DELETE CASCADE,
  client_name TEXT NOT NULL,
  client_message TEXT NOT NULL DEFAULT '',
  favorite_count INTEGER NOT NULL DEFAULT 0,
  photo_names_json TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_photos_album_sort ON photos(album_id, sort_order);
CREATE INDEX IF NOT EXISTS idx_photos_album_fav ON photos(album_id, is_favorite);
CREATE INDEX IF NOT EXISTS idx_submissions_album ON submissions(album_id, created_at DESC);
