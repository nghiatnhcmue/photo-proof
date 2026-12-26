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
import { maybeAutoSyncAlbum } from "../lib/sync";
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
  cover_photo_id: string | null;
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
  const coverPhoto = album.cover_photo_id
    ? await c.env.DB.prepare("SELECT * FROM photos WHERE id = ? AND album_id = ?")
        .bind(album.cover_photo_id, album.id)
        .first<PhotoRow>()
    : null;

  const allowed = await hasAlbumAccess(c.req.raw, c.env, album, asClient);
  if (!allowed) {
    return c.json({
      requiresPin: true,
      studio,
      album: {
        slug: album.slug,
        title: album.title,
        client_name: album.client_name,
        shoot_date: album.shoot_date,
        cover_photo: coverPhoto
          ? {
              id: coverPhoto.id,
              drive_file_id: coverPhoto.drive_file_id,
              source_type: coverPhoto.source_type,
              custom_url: coverPhoto.custom_url,
            }
          : null,
      },
    });
  }

  const refresh = c.req.query("refresh") === "1";
  const minIntervalMs = refresh ? 15_000 : 45_000;
  const syncResult = await maybeAutoSyncAlbum(c.env, album, {
    minIntervalMs,
    timeoutMs: 6000,
  });

  let activeAlbum = album;
  let activeCoverPhoto = coverPhoto;
  if (syncResult.synced) {
    const refreshed = await c.env.DB.prepare("SELECT * FROM albums WHERE id = ?")
      .bind(album.id)
      .first<AlbumRow>();
    if (refreshed) {
      activeAlbum = refreshed;
      activeCoverPhoto = refreshed.cover_photo_id
        ? await c.env.DB.prepare("SELECT * FROM photos WHERE id = ? AND album_id = ?")
            .bind(refreshed.cover_photo_id, refreshed.id)
            .first<PhotoRow>()
        : null;
    }
  }

  const { results: photos } = await c.env.DB.prepare(
    "SELECT * FROM photos WHERE album_id = ? ORDER BY sort_order ASC, name ASC"
  )
    .bind(activeAlbum.id)
    .all<PhotoRow>();

  const subfolderSet = new Set<string>();
  for (const p of photos) {
    if (p.subfolder) subfolderSet.add(p.subfolder);
  }

  const resolvedCover = activeCoverPhoto || photos[0] || null;

  return c.json({
    requiresPin: false,
    studio,
    album: {
      slug: activeAlbum.slug,
      title: activeAlbum.title,
      client_name: activeAlbum.client_name,
      shoot_date: activeAlbum.shoot_date,
      description: activeAlbum.description,
      allow_download: Boolean(activeAlbum.allow_download),
      max_favorites: activeAlbum.max_favorites,
      is_locked: Boolean(activeAlbum.is_locked),
      status: activeAlbum.status,
      submitted_at: activeAlbum.submitted_at,
      submitted_by: activeAlbum.submitted_by,
      client_message: activeAlbum.client_message,
      has_pin: Boolean(activeAlbum.pin_code),
      auto_sync: Boolean(activeAlbum.auto_sync),
      last_synced_at: activeAlbum.last_synced_at,
      is_demo: activeAlbum.drive_folder_id === "DEMO_FOLDER",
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
    sync: syncResult.synced ? { added: syncResult.added, removed: syncResult.removed } : null,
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

  const photo = await c.env.DB.prepare("SELECT * FROM photos WHERE id = ? AND album_id = ?")
    .bind(photoId, album.id)
    .first<PhotoRow>();
  if (!photo) {
    return c.json({ error: "Không tìm thấy ảnh." }, 404);
  }

  let body: { is_favorite?: boolean | number; retouch_note?: string };
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: "Dữ liệu không hợp lệ." }, 400);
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
      const currentCount = countRow?.cnt ?? 0;
      if (currentCount >= album.max_favorites) {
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
    "SELECT name, retouch_note FROM photos WHERE album_id = ? AND is_favorite = 1 ORDER BY sort_order ASC, name ASC"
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

  // Allow unauthenticated fetch strictly for the cover image on the PIN screen
  const isCover = album.cover_photo_id === photoId;
  if (!isCover && !(await hasAlbumAccess(c.req.raw, c.env, album))) {
    return c.json({ error: "Không có quyền xem ảnh này." }, 401);
  }

  const photo = await c.env.DB.prepare("SELECT * FROM photos WHERE id = ? AND album_id = ?")
    .bind(photoId, album.id)
    .first<PhotoRow>();
  if (!photo) {
    return c.json({ error: "Không tìm thấy ảnh." }, 404);
  }

  if (photo.source_type === "demo" && photo.custom_url) {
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

  const { key: apiKey } = await resolveGoogleApiKey(c.env, c.env.DB);
  return streamDriveImage(
    photo.drive_file_id,
    apiKey,
    size,
    photo.name,
    photo.mime_type,
    false
  );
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

  const photo = await c.env.DB.prepare("SELECT * FROM photos WHERE id = ? AND album_id = ?")
    .bind(photoId, album.id)
    .first<PhotoRow>();
  if (!photo) {
    return c.json({ error: "Không tìm thấy ảnh." }, 404);
  }

  if (photo.source_type === "demo" && photo.custom_url) {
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

  const { key: apiKey } = await resolveGoogleApiKey(c.env, c.env.DB);
  return streamDriveImage(
    photo.drive_file_id,
    apiKey,
    "original",
    photo.name,
    photo.mime_type,
    true
  );
});
