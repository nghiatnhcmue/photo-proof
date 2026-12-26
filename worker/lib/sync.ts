import { fetchDriveFolderImages } from "./gdrive";
import { resolveGoogleApiKey } from "./settings";

export interface SyncResult {
  synced: boolean;
  added: number;
  updated: number;
  removed: number;
  total: number;
  skippedReason?: string;
}

interface SyncAlbumRow {
  id: string;
  drive_folder_id: string;
  include_subfolders: number;
  cover_photo_id: string | null;
}

export async function batchRun(db: D1Database, statements: D1PreparedStatement[]): Promise<void> {
  const chunkSize = 80;
  for (let i = 0; i < statements.length; i += chunkSize) {
    await db.batch(statements.slice(i, i + chunkSize));
  }
}

export function parseSqliteDateMs(val: string | null | undefined): number {
  if (!val) return 0;
  const iso = val.includes("T") ? val : val.replace(" ", "T") + "Z";
  const ms = Date.parse(iso);
  return Number.isNaN(ms) ? 0 : ms;
}

/**
 * Syncs an album's photos from Google Drive while preserving client favorites
 * and retouch notes on existing photos matched by (album_id, drive_file_id).
 */
export async function syncAlbumFromDrive(
  env: Env,
  albumId: string,
  opts?: { signal?: AbortSignal }
): Promise<SyncResult> {
  const album = await env.DB.prepare(
    "SELECT id, drive_folder_id, include_subfolders, cover_photo_id FROM albums WHERE id = ?"
  )
    .bind(albumId)
    .first<SyncAlbumRow>();

  if (!album) {
    return { synced: false, added: 0, updated: 0, removed: 0, total: 0, skippedReason: "not_found" };
  }
  if (album.drive_folder_id === "DEMO_FOLDER") {
    return { synced: false, added: 0, updated: 0, removed: 0, total: 0, skippedReason: "demo" };
  }

  const { key: apiKey } = await resolveGoogleApiKey(env, env.DB);
  if (!apiKey) {
    return { synced: false, added: 0, updated: 0, removed: 0, total: 0, skippedReason: "no_api_key" };
  }

  const remoteImages = await fetchDriveFolderImages(
    album.drive_folder_id,
    apiKey,
    Boolean(album.include_subfolders),
    opts?.signal
  );

  const { results: existingPhotos } = await env.DB.prepare(
    "SELECT id, drive_file_id FROM photos WHERE album_id = ?"
  )
    .bind(album.id)
    .all<{ id: string; drive_file_id: string }>();

  const existingMap = new Map(existingPhotos.map((p) => [p.drive_file_id, p.id]));
  const remoteIds = new Set(remoteImages.map((img) => img.id));

  const stmts: D1PreparedStatement[] = [];
  let added = 0;
  let updated = 0;
  let removed = 0;

  remoteImages.forEach((img, idx) => {
    if (existingMap.has(img.id)) {
      updated++;
    } else {
      added++;
    }
    stmts.push(
      env.DB.prepare(
        `INSERT INTO photos (
          id, album_id, drive_file_id, source_type, name, subfolder,
          mime_type, size_bytes, width, height, taken_at, sort_order
        ) VALUES (?, ?, ?, 'gdrive', ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(album_id, drive_file_id) DO UPDATE SET
          name = excluded.name,
          subfolder = excluded.subfolder,
          mime_type = excluded.mime_type,
          size_bytes = excluded.size_bytes,
          width = excluded.width,
          height = excluded.height,
          taken_at = excluded.taken_at,
          sort_order = excluded.sort_order`
      ).bind(
        crypto.randomUUID(),
        album.id,
        img.id,
        img.name,
        img.subfolder,
        img.mimeType,
        img.sizeBytes,
        img.width,
        img.height,
        img.takenAt,
        idx
      )
    );
  });

  for (const old of existingPhotos) {
    if (!remoteIds.has(old.drive_file_id)) {
      removed++;
      stmts.push(env.DB.prepare("DELETE FROM photos WHERE id = ?").bind(old.id));
    }
  }

  if (stmts.length > 0) {
    await batchRun(env.DB, stmts);
  }

  // Ensure cover_photo_id points to a valid photo (auto-assigns first photo when empty -> populated)
  let nextCoverId = album.cover_photo_id;
  if (nextCoverId) {
    const check = await env.DB.prepare("SELECT id FROM photos WHERE id = ? AND album_id = ?")
      .bind(nextCoverId, album.id)
      .first<{ id: string }>();
    if (!check) nextCoverId = null;
  }
  if (!nextCoverId) {
    const first = await env.DB.prepare(
      "SELECT id FROM photos WHERE album_id = ? ORDER BY sort_order ASC, name ASC LIMIT 1"
    )
      .bind(album.id)
      .first<{ id: string }>();
    nextCoverId = first?.id ?? null;
  }

  await env.DB.prepare(
    "UPDATE albums SET cover_photo_id = ?, last_synced_at = datetime('now'), updated_at = datetime('now') WHERE id = ?"
  )
    .bind(nextCoverId, album.id)
    .run();

  return {
    synced: true,
    added,
    updated,
    removed,
    total: remoteImages.length,
  };
}

/**
 * Opportunistic auto-sync used during client gallery loads/polling.
 * Respects a cooldown window and fails softly so gallery rendering never breaks.
 */
export async function maybeAutoSyncAlbum(
  env: Env,
  album: {
    id: string;
    drive_folder_id: string;
    auto_sync?: number;
    status: string;
    last_synced_at: string | null;
  },
  opts?: { minIntervalMs?: number; timeoutMs?: number }
): Promise<SyncResult> {
  if (album.drive_folder_id === "DEMO_FOLDER") {
    return { synced: false, added: 0, updated: 0, removed: 0, total: 0, skippedReason: "demo" };
  }
  if (!album.auto_sync) {
    return { synced: false, added: 0, updated: 0, removed: 0, total: 0, skippedReason: "disabled" };
  }
  if (album.status === "done") {
    return { synced: false, added: 0, updated: 0, removed: 0, total: 0, skippedReason: "done" };
  }

  const minIntervalMs = opts?.minIntervalMs ?? 45_000;
  const elapsed = Date.now() - parseSqliteDateMs(album.last_synced_at);
  if (album.last_synced_at && elapsed >= 0 && elapsed < minIntervalMs) {
    return { synced: false, added: 0, updated: 0, removed: 0, total: 0, skippedReason: "cooldown" };
  }

  try {
    const signal = AbortSignal.timeout(opts?.timeoutMs ?? 6000);
    const result = await syncAlbumFromDrive(env, album.id, { signal });
    if (result.synced && (result.added > 0 || result.removed > 0)) {
      console.log(
        JSON.stringify({
          message: "auto-sync updated album",
          albumId: album.id,
          added: result.added,
          removed: result.removed,
          total: result.total,
        })
      );
    }
    return result;
  } catch (err) {
    console.warn(
      JSON.stringify({
        message: "auto-sync skipped due to error",
        albumId: album.id,
        error: err instanceof Error ? err.message : String(err),
      })
    );
    return { synced: false, added: 0, updated: 0, removed: 0, total: 0, skippedReason: "error" };
  }
}

/**
 * Scheduled cron sync for active Google Drive albums.
 */
export async function syncActiveAlbumsCron(env: Env, cronExpr: string): Promise<void> {
  const { results } = await env.DB.prepare(
    `SELECT id FROM albums
     WHERE auto_sync = 1
       AND drive_folder_id != 'DEMO_FOLDER'
       AND status IN ('open', 'submitted')
     ORDER BY COALESCE(last_synced_at, '1970-01-01') ASC
     LIMIT 15`
  ).all<{ id: string }>();

  let syncedCount = 0;
  let addedTotal = 0;
  let removedTotal = 0;
  let failedCount = 0;

  for (const row of results) {
    try {
      const res = await syncAlbumFromDrive(env, row.id, {
        signal: AbortSignal.timeout(10_000),
      });
      if (res.synced) {
        syncedCount++;
        addedTotal += res.added;
        removedTotal += res.removed;
      }
    } catch (err) {
      failedCount++;
      console.warn(
        JSON.stringify({
          message: "cron sync failed for album",
          albumId: row.id,
          error: err instanceof Error ? err.message : String(err),
        })
      );
    }
  }

  console.log(
    JSON.stringify({
      message: "cron auto-sync finished",
      cron: cronExpr,
      candidates: results.length,
      syncedCount,
      addedTotal,
      removedTotal,
      failedCount,
    })
  );
}
