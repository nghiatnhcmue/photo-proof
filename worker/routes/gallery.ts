import { Hono } from "hono";
import {
  getCookie,
  setCookieHeader,
  signSession,
  timingSafeEqualStr,
  verifySession,
} from "../lib/crypto";
import { buildContentDisposition, streamDriveImage } from "../lib/gdrive";
import { getSessionSecret, getStudioInfo, resolveGoogleApiKey } from "../lib/settings";
import {
  getCachedDriveImages,
  getSparsePhotoActions,
  mergeDrivePhotosWithActions,
  syncAlbumSummaryIfChanged,
} from "../lib/driveCache";
import { isAdminAuthenticated } from "./admin";

const PIN_SESSION_TTL = 60 * 60 * 24 * 30; // 30 days

interface AlbumRow {
  id: string;
  slug: string;
  title: string;
  client_name: string;
  shoot_date: string;
  description: string;
  drive_folder_id: string;
  include_subfolders: number;
  cover_photo_id: string | null;
  cover_drive_file_id: string;
  cached_photo_count: number;
  pin_code: string;
  allow_download: number;
  max_favorites: number | null;
  is_locked: number;
  status: string;
  submitted_at: string | null;
  submitted_by: string;
  client_message: string;
  auto_sync: number;
  last_synced_at: string | null;
}

interface PhotoRow {
  id: string;
  album_id: string;
  drive_file_id: string;
  source_type: string;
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

function pinCookieName(slug: string): string {
  return `pp_pin_${slug.replace(/[^a-zA-Z0-9_-]/g, "_")}`;
}

async function hasAlbumAccess(
  request: Request,
  env: Env,
  album: AlbumRow,
  forceClientView = false
): Promise<boolean> {
  if (!album.pin_code) return true;
  if (!forceClientView && (await isAdminAuthenticated(request, env))) {
    return true;
  }
  const token = getCookie(request, pinCookieName(album.slug));
  if (!token) return false;
  const payload = await verifySession(token, getSessionSecret(env));
  return payload?.slug === album.slug;
}

function serializePublicPhoto(p: PhotoRow) {
  return {
    id: p.id,
    drive_file_id: p.drive_file_id,
    source_type: p.source_type,
    custom_url: p.custom_url,
    name: p.name,
    subfolder: p.subfolder,
    mime_type: p.mime_type,
    size_bytes: p.size_bytes,
    width: p.width,
    height: p.height,
    taken_at: p.taken_at,
    sort_order: p.sort_order,
    is_favorite: p.is_favorite,
    favorited_at: p.favorited_at,
    retouch_note: p.retouch_note,
    note_updated_at: p.note_updated_at,
  };
}

export const galleryRoutes = new Hono<{ Bindings: Env }>();

galleryRoutes.get("/:slug", async (c) => {
  const slug = c.req.param("slug");
  const asClient = c.req.query("asClient") === "1";

  const album = await c.env.DB.prepare("SELECT * FROM albums WHERE slug = ?")
    .bind(slug)
    .first<AlbumRow>();
  if (!album) {
    return c.json({ error: "Không tìm thấy album này hoặc link đã hết hạn." }, 404);
  }

  const studio = await getStudioInfo(c.env.DB);
  const isDemo = album.drive_folder_id === "DEMO_FOLDER";

  const allowed = await hasAlbumAccess(c.req.raw, c.env, album, asClient);
  if (!allowed) {
    let lockedCover: {
      id: string;
      drive_file_id: string;
      source_type: string;
      custom_url: string | null;
    } | null = null;

    if (isDemo && album.cover_photo_id) {
      const cp = await c.env.DB.prepare(
        "SELECT id, drive_file_id, source_type, custom_url FROM photos WHERE id = ? AND album_id = ?"
      )
        .bind(album.cover_photo_id, album.id)
        .first<{
          id: string;
          drive_file_id: string;
          source_type: string;
          custom_url: string | null;
        }>();
      lockedCover = cp ?? null;
    } else if (!isDemo && album.cover_drive_file_id) {
      lockedCover = {
        id: album.cover_drive_file_id,
        drive_file_id: album.cover_drive_file_id,
        source_type: "gdrive",
        custom_url: null,
      };
    }

    return c.json({
      requiresPin: true,
      studio,
      album: {
        slug: album.slug,
        title: album.title,
        client_name: album.client_name,
        shoot_date: album.shoot_date,
        cover_photo: lockedCover,
      },
    });
  }

  // DEMO albums stay in D1
  if (isDemo) {
    const coverPhoto = album.cover_photo_id
      ? await c.env.DB.prepare("SELECT * FROM photos WHERE id = ? AND album_id = ?")
          .bind(album.cover_photo_id, album.id)
          .first<PhotoRow>()
      : null;

    const { results: photos } = await c.env.DB.prepare(
      "SELECT * FROM photos WHERE album_id = ? ORDER BY sort_order ASC, name ASC"
    )
      .bind(album.id)
      .all<PhotoRow>();

    const subfolderSet = new Set<string>();
    for (const p of photos) {
      if (p.subfolder) subfolderSet.add(p.subfolder);
    }

    const resolvedCover = coverPhoto || photos[0] || null;
    return c.json({
      requiresPin: false,
      studio,
      album: {
        slug: album.slug,
        title: album.title,
        client_name: album.client_name,
        shoot_date: album.shoot_date,
        description: album.description,
        allow_download: Boolean(album.allow_download),
        max_favorites: album.max_favorites,
        is_locked: Boolean(album.is_locked),
        status: album.status,
        submitted_at: album.submitted_at,
        submitted_by: album.submitted_by,
        client_message: album.client_message,
        has_pin: Boolean(album.pin_code),
        auto_sync: false,
        last_synced_at: album.last_synced_at,
        is_demo: true,
        cover_photo: resolvedCover
          ? {
              id: resolvedCover.id,
              drive_file_id: resolvedCover.drive_file_id,
              source_type: resolvedCover.source_type,
              custom_url: resolvedCover.custom_url,
            }
          : null,
      },
      photos: photos.map(serializePublicPhoto),
      subfolders: Array.from(subfolderSet),
      sync: null,
    });
  }

  // DRIVE-FIRST: read file list from Edge Cache / Drive API + merge sparse favorites/notes from D1
  const refresh = c.req.query("refresh") === "1";
  const ttlSeconds = album.auto_sync && album.status !== "done" ? 45 : 300;

  let images;
  let fromCache = true;
  try {
    const res = await getCachedDriveImages(
      c.env,
      album.drive_folder_id,
      Boolean(album.include_subfolders),
      {
        forceRefresh: refresh,
        ttlSeconds,
        signal: AbortSignal.timeout(8000),
      }
    );
    images = res.images;
    fromCache = res.fromCache;
  } catch (err) {
    console.warn(
      JSON.stringify({
        message: "drive read failed on gallery load",
        slug: album.slug,
        error: err instanceof Error ? err.message : String(err),
      })
    );
    return c.json(
      {
        error:
          "Tạm thời chưa đọc được thư mục Google Drive. Vui lòng thử lại sau vài giây.",
      },
      502
    );
  }

  const actions = await getSparsePhotoActions(c.env.DB, album.id);
  const merged = mergeDrivePhotosWithActions(images, actions);

  const subfolderSet = new Set<string>();
  for (const p of merged) {
    if (p.subfolder) subfolderSet.add(p.subfolder);
  }

  const prevCount = album.cached_photo_count ?? 0;
  const added = Math.max(0, images.length - prevCount);
  const removed = Math.max(0, prevCount - images.length);

  // Only writes 1 row to D1 if count or fallback cover actually changed (otherwise 0 writes!)
  if (
    images.length !== prevCount ||
    (!album.cover_drive_file_id && images.length > 0)
  ) {
    c.executionCtx.waitUntil(syncAlbumSummaryIfChanged(c.env.DB, album, images));
  }

  const coverDriveId =
    album.cover_drive_file_id && images.some((i) => i.id === album.cover_drive_file_id)
      ? album.cover_drive_file_id
      : images[0]?.id || "";

  return c.json({
    requiresPin: false,
    studio,
    album: {
      slug: album.slug,
      title: album.title,
      client_name: album.client_name,
      shoot_date: album.shoot_date,
      description: album.description,
      allow_download: Boolean(album.allow_download),
      max_favorites: album.max_favorites,
      is_locked: Boolean(album.is_locked),
      status: album.status,
      submitted_at: album.submitted_at,
      submitted_by: album.submitted_by,
      client_message: album.client_message,
      has_pin: Boolean(album.pin_code),
      auto_sync: Boolean(album.auto_sync),
      last_synced_at: album.last_synced_at,
      is_demo: false,
      cover_photo: coverDriveId
        ? {
            id: coverDriveId,
            drive_file_id: coverDriveId,
            source_type: "gdrive",
            custom_url: null,
          }
        : null,
    },
    photos: merged,
    subfolders: Array.from(subfolderSet),
    sync: !fromCache && (added > 0 || removed > 0) ? { added, removed } : null,
  });
});

galleryRoutes.post("/:slug/unlock", async (c) => {
  const slug = c.req.param("slug");
  const album = await c.env.DB.prepare("SELECT * FROM albums WHERE slug = ?")
    .bind(slug)
    .first<AlbumRow>();
  if (!album) {
    return c.json({ error: "Không tìm thấy album." }, 404);
  }
  if (!album.pin_code) {
    return c.json({ ok: true });
  }

  let body: { pin?: string };
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: "Dữ liệu không hợp lệ." }, 400);
  }

  const pin = typeof body.pin === "string" ? body.pin.trim() : "";
  const ok = await timingSafeEqualStr(pin, album.pin_code);
  if (!ok) {
    return c.json({ error: "Mã PIN không đúng. Vui lòng thử lại." }, 401);
  }

  const token = await signSession({ slug: album.slug }, getSessionSecret(c.env), PIN_SESSION_TTL);
  c.header("Set-Cookie", setCookieHeader(c.req.raw, pinCookieName(album.slug), token, PIN_SESSION_TTL));
  return c.json({ ok: true });
});

galleryRoutes.patch("/:slug/photos/:photoId", async (c) => {
  const slug = c.req.param("slug");
  const photoId = c.req.param("photoId");

  const album = await c.env.DB.prepare("SELECT * FROM albums WHERE slug = ?")
    .bind(slug)
    .first<AlbumRow>();
  if (!album) {
    return c.json({ error: "Không tìm thấy album." }, 404);
  }
  if (!(await hasAlbumAccess(c.req.raw, c.env, album))) {
    return c.json({ error: "Vui lòng nhập mã PIN để mở album." }, 401);
  }
  if (album.is_locked) {
    return c.json(
      { error: "Album đã được nhiếp ảnh gia khóa chọn ảnh. Không thể thay đổi thêm." },
      423
    );
  }

  let body: { is_favorite?: boolean | number; retouch_note?: string };
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: "Dữ liệu không hợp lệ." }, 400);
  }

  // DEMO album path (existing D1 rows)
  if (album.drive_folder_id === "DEMO_FOLDER") {
    const photo = await c.env.DB.prepare("SELECT * FROM photos WHERE id = ? AND album_id = ?")
      .bind(photoId, album.id)
      .first<PhotoRow>();
    if (!photo) {
      return c.json({ error: "Không tìm thấy ảnh." }, 404);
    }

    let nextFavorite = photo.is_favorite;
    let nextFavoritedAt = photo.favorited_at;
    if (body.is_favorite !== undefined) {
      const wantsFav = body.is_favorite ? 1 : 0;
      if (wantsFav === 1 && photo.is_favorite === 0 && album.max_favorites && album.max_favorites > 0) {
        const countRow = await c.env.DB.prepare(
          "SELECT COUNT(*) AS cnt FROM photos WHERE album_id = ? AND is_favorite = 1"
        )
          .bind(album.id)
          .first<{ cnt: number }>();
        if ((countRow?.cnt ?? 0) >= album.max_favorites) {
          return c.json(
            {
              error: `Đã đạt giới hạn tối đa ${album.max_favorites} ảnh trong gói chụp. Bỏ tim ảnh khác để chọn ảnh này.`,
            },
            409
          );
        }
      }
      nextFavorite = wantsFav;
      nextFavoritedAt = wantsFav === 1 ? new Date().toISOString() : null;
    }

    let nextNote = photo.retouch_note;
    let nextNoteUpdatedAt = photo.note_updated_at;
    if (typeof body.retouch_note === "string") {
      nextNote = body.retouch_note.trim().slice(0, 600);
      nextNoteUpdatedAt = new Date().toISOString();
    }

    await c.env.DB.prepare(
      `UPDATE photos SET
         is_favorite = ?, favorited_at = ?, retouch_note = ?, note_updated_at = ?
       WHERE id = ? AND album_id = ?`
    )
      .bind(nextFavorite, nextFavoritedAt, nextNote, nextNoteUpdatedAt, photoId, album.id)
      .run();

    const [updatedPhoto, favCountRow] = await Promise.all([
      c.env.DB.prepare("SELECT * FROM photos WHERE id = ?").bind(photoId).first<PhotoRow>(),
      c.env.DB.prepare("SELECT COUNT(*) AS cnt FROM photos WHERE album_id = ? AND is_favorite = 1")
        .bind(album.id)
        .first<{ cnt: number }>(),
    ]);

    return c.json({
      photo: updatedPhoto ? serializePublicPhoto(updatedPhoto) : null,
      favoriteCount: favCountRow?.cnt ?? 0,
    });
  }

  // SPARSE D1 path for Google Drive albums (photoId === drive_file_id)
  const existing = await c.env.DB.prepare(
    "SELECT * FROM photos WHERE album_id = ? AND (drive_file_id = ? OR id = ?)"
  )
    .bind(album.id, photoId, photoId)
    .first<PhotoRow>();

  const { images } = await getCachedDriveImages(
    c.env,
    album.drive_folder_id,
    Boolean(album.include_subfolders)
  );
  const driveMeta = images.find((img) => img.id === photoId || img.id === existing?.drive_file_id);
  if (!driveMeta && !existing) {
    return c.json({ error: "Không tìm thấy ảnh trong album." }, 404);
  }

  const driveFileId = driveMeta?.id ?? existing!.drive_file_id;
  const prevFav = existing?.is_favorite ?? 0;
  const prevFavAt = existing?.favorited_at ?? null;
  const prevNote = existing?.retouch_note ?? "";
  const prevNoteAt = existing?.note_updated_at ?? null;

  let nextFavorite = prevFav;
  let nextFavoritedAt = prevFavAt;
  if (body.is_favorite !== undefined) {
    const wantsFav = body.is_favorite ? 1 : 0;
    if (wantsFav === 1 && prevFav === 0 && album.max_favorites && album.max_favorites > 0) {
      const countRow = await c.env.DB.prepare(
        "SELECT COUNT(*) AS cnt FROM photos WHERE album_id = ? AND is_favorite = 1"
      )
        .bind(album.id)
        .first<{ cnt: number }>();
      if ((countRow?.cnt ?? 0) >= album.max_favorites) {
        return c.json(
          {
            error: `Đã đạt giới hạn tối đa ${album.max_favorites} ảnh trong gói chụp. Bỏ tim ảnh khác để chọn ảnh này.`,
          },
          409
        );
      }
    }
    nextFavorite = wantsFav;
    nextFavoritedAt = wantsFav === 1 ? new Date().toISOString() : null;
  }

  let nextNote = prevNote;
  let nextNoteUpdatedAt = prevNoteAt;
  if (typeof body.retouch_note === "string") {
    nextNote = body.retouch_note.trim().slice(0, 600);
    nextNoteUpdatedAt = nextNote ? new Date().toISOString() : null;
  }

  if (nextFavorite === 0 && nextNote === "") {
    if (existing) {
      await c.env.DB.prepare("DELETE FROM photos WHERE album_id = ? AND drive_file_id = ?")
        .bind(album.id, driveFileId)
        .run();
    }
  } else {
    await c.env.DB.prepare(
      `INSERT INTO photos (
        id, album_id, drive_file_id, source_type, name, subfolder,
        mime_type, size_bytes, width, height, taken_at, sort_order,
        is_favorite, favorited_at, retouch_note, note_updated_at
      ) VALUES (?, ?, ?, 'gdrive', ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?)
      ON CONFLICT(album_id, drive_file_id) DO UPDATE SET
        name = excluded.name,
        subfolder = excluded.subfolder,
        mime_type = excluded.mime_type,
        size_bytes = excluded.size_bytes,
        width = excluded.width,
        height = excluded.height,
        taken_at = excluded.taken_at,
        is_favorite = excluded.is_favorite,
        favorited_at = excluded.favorited_at,
        retouch_note = excluded.retouch_note,
        note_updated_at = excluded.note_updated_at`
    )
      .bind(
        existing?.id || crypto.randomUUID(),
        album.id,
        driveFileId,
        driveMeta?.name ?? existing!.name,
        driveMeta?.subfolder ?? existing!.subfolder,
        driveMeta?.mimeType ?? existing!.mime_type,
        driveMeta?.sizeBytes ?? existing!.size_bytes,
        driveMeta?.width ?? existing!.width,
        driveMeta?.height ?? existing!.height,
        driveMeta?.takenAt ?? existing?.taken_at ?? null,
        nextFavorite,
        nextFavoritedAt,
        nextNote,
        nextNoteUpdatedAt
      )
      .run();
  }

  const favCountRow = await c.env.DB.prepare(
    "SELECT COUNT(*) AS cnt FROM photos WHERE album_id = ? AND is_favorite = 1"
  )
    .bind(album.id)
    .first<{ cnt: number }>();

  return c.json({
    photo: {
      id: driveFileId,
      drive_file_id: driveFileId,
      source_type: "gdrive",
      custom_url: null,
      name: driveMeta?.name ?? existing!.name,
      subfolder: driveMeta?.subfolder ?? existing!.subfolder,
      mime_type: driveMeta?.mimeType ?? existing!.mime_type,
      size_bytes: driveMeta?.sizeBytes ?? existing!.size_bytes,
      width: driveMeta?.width ?? existing!.width,
      height: driveMeta?.height ?? existing!.height,
      taken_at: driveMeta?.takenAt ?? existing?.taken_at ?? null,
      sort_order: 0,
      is_favorite: nextFavorite,
      favorited_at: nextFavoritedAt,
      retouch_note: nextNote,
      note_updated_at: nextNoteUpdatedAt,
    },
    favoriteCount: favCountRow?.cnt ?? 0,
  });
});

galleryRoutes.post("/:slug/submit", async (c) => {
  const slug = c.req.param("slug");
  const album = await c.env.DB.prepare("SELECT * FROM albums WHERE slug = ?")
    .bind(slug)
    .first<AlbumRow>();
  if (!album) {
    return c.json({ error: "Không tìm thấy album." }, 404);
  }
  if (!(await hasAlbumAccess(c.req.raw, c.env, album))) {
    return c.json({ error: "Vui lòng nhập mã PIN để mở album." }, 401);
  }
  if (album.is_locked) {
    return c.json({ error: "Album đã bị khóa chọn ảnh." }, 423);
  }

  let body: { clientName?: string; clientMessage?: string };
  try {
    body = await c.req.json();
  } catch {
    body = {};
  }

  const { results: favPhotos } = await c.env.DB.prepare(
    "SELECT name, retouch_note FROM photos WHERE album_id = ? AND is_favorite = 1 ORDER BY subfolder ASC, name ASC"
  )
    .bind(album.id)
    .all<{ name: string; retouch_note: string }>();

  if (favPhotos.length === 0) {
    return c.json({ error: "Vui lòng tim ít nhất 1 ảnh trước khi gửi danh sách." }, 400);
  }

  const submittedBy = (body.clientName ?? album.client_name ?? "Khách hàng").trim().slice(0, 100);
  const clientMessage = (body.clientMessage ?? "").trim().slice(0, 1000);
  const now = new Date().toISOString();
  const submissionId = crypto.randomUUID();

  await c.env.DB.batch([
    c.env.DB.prepare(
      `INSERT INTO submissions (id, album_id, client_name, client_message, favorite_count, photo_names_json)
       VALUES (?, ?, ?, ?, ?, ?)`
    ).bind(
      submissionId,
      album.id,
      submittedBy,
      clientMessage,
      favPhotos.length,
      JSON.stringify(favPhotos.map((p) => ({ name: p.name, note: p.retouch_note })))
    ),
    c.env.DB.prepare(
      `UPDATE albums SET
         status = 'submitted',
         submitted_at = ?,
         submitted_by = ?,
         client_message = ?,
         updated_at = datetime('now')
       WHERE id = ?`
    ).bind(now, submittedBy, clientMessage, album.id),
  ]);

  console.log(
    JSON.stringify({
      message: "client submitted photo selection",
      albumId: album.id,
      slug: album.slug,
      favoriteCount: favPhotos.length,
    })
  );

  return c.json({
    ok: true,
    status: "submitted",
    submitted_at: now,
    submitted_by: submittedBy,
    client_message: clientMessage,
    favorite_count: favPhotos.length,
  });
});

galleryRoutes.get("/:slug/photos/:photoId/image", async (c) => {
  const slug = c.req.param("slug");
  const photoId = c.req.param("photoId");
  const size = c.req.query("size") === "preview" ? "preview" : "thumb";

  const album = await c.env.DB.prepare("SELECT * FROM albums WHERE slug = ?")
    .bind(slug)
    .first<AlbumRow>();
  if (!album) {
    return c.json({ error: "Không tìm thấy album." }, 404);
  }

  const isDemo = album.drive_folder_id === "DEMO_FOLDER";
  const isCover = isDemo
    ? album.cover_photo_id === photoId
    : album.cover_drive_file_id === photoId;
  if (!isCover && !(await hasAlbumAccess(c.req.raw, c.env, album))) {
    return c.json({ error: "Không có quyền xem ảnh này." }, 401);
  }

  if (isDemo) {
    const photo = await c.env.DB.prepare("SELECT * FROM photos WHERE id = ? AND album_id = ?")
      .bind(photoId, album.id)
      .first<PhotoRow>();
    if (!photo || !photo.custom_url) {
      return c.json({ error: "Không tìm thấy ảnh." }, 404);
    }
    const upstream = await fetch(photo.custom_url);
    if (!upstream.ok || !upstream.body) {
      return c.json({ error: "Không thể tải ảnh mẫu." }, 502);
    }
    return new Response(upstream.body, {
      status: 200,
      headers: {
        "Content-Type": upstream.headers.get("Content-Type") || "image/jpeg",
        "Cache-Control": "public, max-age=86400",
      },
    });
  }

  let filename = `${photoId}.jpg`;
  let mimeType = "image/jpeg";
  let driveId = photoId;
  if (!isCover) {
    const { images } = await getCachedDriveImages(
      c.env,
      album.drive_folder_id,
      Boolean(album.include_subfolders)
    );
    const meta = images.find((i) => i.id === photoId);
    if (meta) {
      driveId = meta.id;
      filename = meta.name;
      mimeType = meta.mimeType;
    } else {
      const sparse = await c.env.DB.prepare(
        "SELECT drive_file_id, name, mime_type FROM photos WHERE album_id = ? AND (drive_file_id = ? OR id = ?)"
      )
        .bind(album.id, photoId, photoId)
        .first<{ drive_file_id: string; name: string; mime_type: string }>();
      if (!sparse) {
        return c.json({ error: "Không tìm thấy ảnh." }, 404);
      }
      driveId = sparse.drive_file_id;
      filename = sparse.name;
      mimeType = sparse.mime_type;
    }
  }

  const { key: apiKey } = await resolveGoogleApiKey(c.env, c.env.DB);
  return streamDriveImage(driveId, apiKey, size, filename, mimeType, false);
});

galleryRoutes.get("/:slug/photos/:photoId/download", async (c) => {
  const slug = c.req.param("slug");
  const photoId = c.req.param("photoId");

  const album = await c.env.DB.prepare("SELECT * FROM albums WHERE slug = ?")
    .bind(slug)
    .first<AlbumRow>();
  if (!album) {
    return c.json({ error: "Không tìm thấy album." }, 404);
  }
  if (!(await hasAlbumAccess(c.req.raw, c.env, album))) {
    return c.json({ error: "Vui lòng nhập mã PIN để tải ảnh." }, 401);
  }
  if (!album.allow_download) {
    return c.json({ error: "Nhiếp ảnh gia đã tắt quyền tải ảnh cho album này." }, 403);
  }

  if (album.drive_folder_id === "DEMO_FOLDER") {
    const photo = await c.env.DB.prepare("SELECT * FROM photos WHERE id = ? AND album_id = ?")
      .bind(photoId, album.id)
      .first<PhotoRow>();
    if (!photo || !photo.custom_url) {
      return c.json({ error: "Không tìm thấy ảnh." }, 404);
    }
    const upstream = await fetch(photo.custom_url);
    if (!upstream.ok || !upstream.body) {
      return c.json({ error: "Không thể tải ảnh mẫu." }, 502);
    }
    const headers = new Headers();
    headers.set("Content-Type", upstream.headers.get("Content-Type") || "image/jpeg");
    const len = upstream.headers.get("Content-Length");
    if (len) headers.set("Content-Length", len);
    headers.set("Content-Disposition", buildContentDisposition(photo.name, true));
    headers.set("Cache-Control", "private, max-age=3600");
    return new Response(upstream.body, { status: 200, headers });
  }

  const { images } = await getCachedDriveImages(
    c.env,
    album.drive_folder_id,
    Boolean(album.include_subfolders)
  );
  const meta = images.find((i) => i.id === photoId);
  let driveId = meta?.id ?? "";
  let filename = meta?.name ?? "";
  let mimeType = meta?.mimeType ?? "image/jpeg";

  if (!meta) {
    const sparse = await c.env.DB.prepare(
      "SELECT drive_file_id, name, mime_type FROM photos WHERE album_id = ? AND (drive_file_id = ? OR id = ?)"
    )
      .bind(album.id, photoId, photoId)
      .first<{ drive_file_id: string; name: string; mime_type: string }>();
    if (!sparse) {
      return c.json({ error: "Không tìm thấy ảnh." }, 404);
    }
    driveId = sparse.drive_file_id;
    filename = sparse.name;
    mimeType = sparse.mime_type;
  }

  const { key: apiKey } = await resolveGoogleApiKey(c.env, c.env.DB);
  return streamDriveImage(driveId, apiKey, "original", filename, mimeType, true);
});
