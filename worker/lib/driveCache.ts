import { DriveError, fetchDriveFolderImages, type DriveImageItem } from "./gdrive";
import { resolveGoogleApiKey } from "./settings";

export interface SavedPhotoAction {
  id: string;
  drive_file_id: string;
  name: string;
  subfolder: string;
  is_favorite: number;
  favorited_at: string | null;
  retouch_note: string;
  note_updated_at: string | null;
}

export interface MergedPhoto {
  id: string;
  drive_file_id: string;
  source_type: "gdrive" | "demo";
  custom_url: string | null;
  name: string;
  subfolder: string;
  mime_type: string;
  size_bytes: number;
  width: number;
  height: number;
  taken_at: string | null;
  sort_order: number;
  is_favorite: number;
  favorited_at: string | null;
  retouch_note: string;
  note_updated_at: string | null;
}

export async function batchRun(db: D1Database, statements: D1PreparedStatement[]): Promise<void> {
  const chunkSize = 80;
  for (let i = 0; i < statements.length; i += chunkSize) {
    await db.batch(statements.slice(i, i + chunkSize));
  }
}

function buildDriveCacheRequest(folderId: string, includeSubfolders: boolean): Request {
  return new Request(
    `https://lumiproof-cache.internal/v1/drive/${encodeURIComponent(folderId)}?sub=${
      includeSubfolders ? 1 : 0
    }`
  );
}

/**
 * Reads a Google Drive folder's image list directly from Drive API v3 and caches
 * it in Cloudflare's Edge Cache (`caches.default`) so viewing/polling uses 0 D1 writes.
 */
export async function getCachedDriveImages(
  env: Env,
  folderId: string,
  includeSubfolders: boolean,
  opts?: { forceRefresh?: boolean; ttlSeconds?: number; signal?: AbortSignal }
): Promise<{ images: DriveImageItem[]; fromCache: boolean }> {
  const cacheKey = buildDriveCacheRequest(folderId, includeSubfolders);
  const ttlSeconds = opts?.ttlSeconds ?? 60;

  if (!opts?.forceRefresh) {
    try {
      const cached = await caches.default.match(cacheKey);
      if (cached) {
        const images = (await cached.json()) as DriveImageItem[];
        return { images, fromCache: true };
      }
    } catch {
      // Cache API unavailable or corrupt entry — fall through to Drive fetch
    }
  }

  const { key: apiKey } = await resolveGoogleApiKey(env, env.DB);
  if (!apiKey) {
    throw new DriveError(
      "Chưa cấu hình Google API Key. Vui lòng vào mục 'Cài đặt' để dán Google API Key (miễn phí).",
      400
    );
  }

  const images = await fetchDriveFolderImages(folderId, apiKey, includeSubfolders, opts?.signal);

  try {
    const cacheResp = new Response(JSON.stringify(images), {
      status: 200,
      headers: {
        "Content-Type": "application/json",
        "Cache-Control": `public, max-age=${ttlSeconds}`,
      },
    });
    await caches.default.put(cacheKey, cacheResp);
  } catch {
    // Non-fatal if Edge Cache refuses write in local dev
  }

  return { images, fromCache: false };
}

/**
 * Fetches ONLY sparse photo rows from D1 (photos the client has hearted or noted).
 */
export async function getSparsePhotoActions(
  db: D1Database,
  albumId: string
): Promise<SavedPhotoAction[]> {
  const { results } = await db
    .prepare(
      `SELECT id, drive_file_id, name, subfolder, is_favorite, favorited_at, retouch_note, note_updated_at
       FROM photos
       WHERE album_id = ? AND (is_favorite = 1 OR trim(retouch_note) != '')`
    )
    .bind(albumId)
    .all<SavedPhotoAction>();
  return results;
}

export interface PhotoActionLike {
  drive_file_id: string;
  is_favorite: number;
  favorited_at: string | null;
  retouch_note: string;
  note_updated_at: string | null;
}

/**
 * Merges live Drive image metadata with sparse client favorites & retouch notes.
 */
export function mergeDrivePhotosWithActions(
  driveImages: DriveImageItem[],
  actions: PhotoActionLike[]
): MergedPhoto[] {
  const len = driveImages.length;
  const out = new Array<MergedPhoto>(len);

  if (actions.length === 0) {
    for (let i = 0; i < len; i++) {
      const img = driveImages[i];
      out[i] = {
        id: img.id,
        drive_file_id: img.id,
        source_type: "gdrive",
        custom_url: null,
        name: img.name,
        subfolder: img.subfolder,
        mime_type: img.mimeType,
        size_bytes: img.sizeBytes,
        width: img.width,
        height: img.height,
        taken_at: img.takenAt,
        sort_order: i,
        is_favorite: 0,
        favorited_at: null,
        retouch_note: "",
        note_updated_at: null,
      };
    }
    return out;
  }

  const map = new Map<string, PhotoActionLike>();
  for (let i = 0; i < actions.length; i++) {
    map.set(actions[i].drive_file_id, actions[i]);
  }

  for (let i = 0; i < len; i++) {
    const img = driveImages[i];
    const act = map.get(img.id);
    out[i] = {
      id: img.id,
      drive_file_id: img.id,
      source_type: "gdrive",
      custom_url: null,
      name: img.name,
      subfolder: img.subfolder,
      mime_type: img.mimeType,
      size_bytes: img.sizeBytes,
      width: img.width,
      height: img.height,
      taken_at: img.takenAt,
      sort_order: i,
      is_favorite: act?.is_favorite ?? 0,
      favorited_at: act?.favorited_at ?? null,
      retouch_note: act?.retouch_note ?? "",
      note_updated_at: act?.note_updated_at ?? null,
    };
  }
  return out;
}

/**
 * Updates cached album summary (count & fallback cover) ONLY when it actually changes.
 * Produces 0 D1 writes when the Drive folder has the same count and valid cover.
 */
export async function syncAlbumSummaryIfChanged(
  db: D1Database,
  album: { id: string; cached_photo_count: number; cover_drive_file_id: string },
  images: DriveImageItem[]
): Promise<boolean> {
  const nextCount = images.length;
  const hasCurrentCover =
    Boolean(album.cover_drive_file_id) && images.some((i) => i.id === album.cover_drive_file_id);
  const nextCover = hasCurrentCover ? album.cover_drive_file_id : images[0]?.id ?? "";

  if (nextCount === album.cached_photo_count && nextCover === album.cover_drive_file_id) {
    return false;
  }

  try {
    await db
      .prepare(
        `UPDATE albums
         SET cached_photo_count = ?, cover_drive_file_id = ?, last_synced_at = datetime('now'), updated_at = datetime('now')
         WHERE id = ?`
      )
      .bind(nextCount, nextCover, album.id)
      .run();
    return true;
  } catch (err) {
    // Non-fatal if D1 daily write quota is temporarily reached
    console.warn(
      JSON.stringify({
        message: "d1 summary update skipped",
        albumId: album.id,
        error: err instanceof Error ? err.message : String(err),
      })
    );
    return false;
  }
}
