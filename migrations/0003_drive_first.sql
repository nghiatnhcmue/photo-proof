ALTER TABLE albums ADD COLUMN cached_photo_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE albums ADD COLUMN cover_drive_file_id TEXT NOT NULL DEFAULT '';

-- Backfill photo counts and cover_drive_file_id from existing rows BEFORE cleanup
UPDATE albums
SET
  cached_photo_count = (SELECT COUNT(*) FROM photos p WHERE p.album_id = albums.id),
  cover_drive_file_id = COALESCE(
    (SELECT p.drive_file_id FROM photos p WHERE p.id = albums.cover_photo_id LIMIT 1),
    (SELECT p.drive_file_id FROM photos p WHERE p.album_id = albums.id ORDER BY p.sort_order ASC, p.name ASC LIMIT 1),
    ''
  );

-- Keep D1 sparse: remove untouched Google Drive photo rows (preserve all demo photos, favorites, and notes)
DELETE FROM photos
WHERE source_type = 'gdrive'
  AND is_favorite = 0
  AND trim(retouch_note) = '';
