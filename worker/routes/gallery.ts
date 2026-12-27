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

  const stub = c.env.ALBUM_STATE.getByName(album.id);

  // DEMO albums: read demo photos from D1 (read-only), overlay live hearts/notes from Durable Object
  if (isDemo) {
    const [coverPhoto, photosRes, doActions, doSummary] = await Promise.all([
      album.cover_photo_id
        ? c.env.DB.prepare("SELECT * FROM photos WHERE id = ? AND album_id = ?")
            .bind(album.cover_photo_id, album.id)
            .first<PhotoRow>()
        : Promise.resolve(null),
      c.env.DB.prepare("SELECT * FROM photos WHERE album_id = ? ORDER BY sort_order ASC, name ASC")
        .bind(album.id)
        .all<PhotoRow>(),
      stub.getAllActions(),
      stub.getSummary(),
    ]);

    const actionMap = new Map(doActions.map((a) => [a.photo_key, a]));
    const photos = photosRes.results.map((p) => {
      const act = actionMap.get(p.id);
      if (!act) return serializePublicPhoto(p);
      return serializePublicPhoto({
        ...p,
        is_favorite: act.is_favorite,
        favorited_at: act.favorited_at,
        retouch_note: act.retouch_note,
        note_updated_at: act.note_updated_at,
      });
    });

    const subfolderSet = new Set<string>();
    for (const p of photos) {
      if (p.subfolder) subfolderSet.add(p.subfolder);
    }

    const resolvedCover = coverPhoto || photosRes.results[0] || null;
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
        status: doSummary.status || album.status,
        submitted_at: doSummary.submittedAt || album.submitted_at,
        submitted_by: doSummary.submittedBy || album.submitted_by,
        client_message: doSummary.clientMessage || album.client_message,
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
      photos,
      subfolders: Array.from(subfolderSet),
      sync: null,
    });
  }

  // DRIVE-FIRST: read file list from Edge Cache / Drive API + merge live Durable Object actions (0 D1 writes!)
  const refresh = c.req.query("refresh") === "1";
  const ttlSeconds = album.auto_sync && album.status !== "done" ? 45 : 300;

  let images;
  let fromCache = true;
  let doActions;
  let doSummary;
  try {
    const [driveRes, actions, summary] = await Promise.all([
      getCachedDriveImages(c.env, album.drive_folder_id, Boolean(album.include_subfolders), {
        forceRefresh: refresh,
        ttlSeconds,
        signal: AbortSignal.timeout(8000),
      }),
      stub.getAllActions(),
      stub.getSummary(),
    ]);
    images = driveRes.images;
    fromCache = driveRes.fromCache;
    doActions = actions;
    doSummary = summary;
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

  const merged = mergeDrivePhotosWithActions(images, doActions);
  const subfolderSet = new Set<string>();
  for (const p of merged) {
    if (p.subfolder) subfolderSet.add(p.subfolder);
  }

  const prevCount = album.cached_photo_count ?? 0;
  const added = Math.max(0, images.length - prevCount);
  const removed = Math.max(0, prevCount - images.length);

  if (images.length !== prevCount || (!album.cover_drive_file_id && images.length > 0)) {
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
      status: doSummary.status || album.status,
      submitted_at: doSummary.submittedAt || album.submitted_at,
      submitted_by: doSummary.submittedBy || album.submitted_by,
      client_message: doSummary.clientMessage || album.client_message,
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

  const stub = c.env.ALBUM_STATE.getByName(album.id);

  // DEMO album path: read-only D1 check + write ONLY to Durable Object (0 D1 writes!)
  if (album.drive_folder_id === "DEMO_FOLDER") {
    const photo = await c.env.DB.prepare("SELECT * FROM photos WHERE id = ? AND album_id = ?")
      .bind(photoId, album.id)
      .first<PhotoRow>();
    if (!photo) {
      return c.json({ error: "Không tìm thấy ảnh." }, 404);
    }

    const res = await stub.updateAction({
      photoKey: photo.id,
      driveFileId: photo.drive_file_id,
      name: photo.name,
      subfolder: photo.subfolder,
      mimeType: photo.mime_type,
      sizeBytes: photo.size_bytes,
      width: photo.width,
      height: photo.height,
      takenAt: photo.taken_at,
      isFavorite: body.is_favorite !== undefined ? Boolean(body.is_favorite) : undefined,
      retouchNote: typeof body.retouch_note === "string" ? body.retouch_note : undefined,
      maxFavorites: album.max_favorites,
    });

    if (!res.ok) {
      return c.json({ error: res.error }, res.status);
    }

    return c.json({
      photo: serializePublicPhoto({
        ...photo,
        is_favorite: res.action.is_favorite,
        favorited_at: res.action.favorited_at,
        retouch_note: res.action.retouch_note,
        note_updated_at: res.action.note_updated_at,
      }),
      favoriteCount: res.favoriteCount,
    });
  }

  // GOOGLE DRIVE album path: Edge-cached Drive verify + write ONLY to Durable Object (0 D1 writes!)
  const { images } = await getCachedDriveImages(
    c.env,
    album.drive_folder_id,
    Boolean(album.include_subfolders)
  );
  const driveMeta = images.find((img) => img.id === photoId);
  if (!driveMeta) {
    return c.json({ error: "Không tìm thấy ảnh trong album." }, 404);
  }

  const res = await stub.updateAction({
    photoKey: driveMeta.id,
    driveFileId: driveMeta.id,
    name: driveMeta.name,
    subfolder: driveMeta.subfolder,
    mimeType: driveMeta.mimeType,
    sizeBytes: driveMeta.sizeBytes,
    width: driveMeta.width,
    height: driveMeta.height,
    takenAt: driveMeta.takenAt,
    isFavorite: body.is_favorite !== undefined ? Boolean(body.is_favorite) : undefined,
    retouchNote: typeof body.retouch_note === "string" ? body.retouch_note : undefined,
    maxFavorites: album.max_favorites,
  });

  if (!res.ok) {
    return c.json({ error: res.error }, res.status);
  }

  return c.json({
    photo: {
      id: driveMeta.id,
      drive_file_id: driveMeta.id,
      source_type: "gdrive",
      custom_url: null,
      name: driveMeta.name,
      subfolder: driveMeta.subfolder,
      mime_type: driveMeta.mimeType,
      size_bytes: driveMeta.sizeBytes,
      width: driveMeta.width,
      height: driveMeta.height,
      taken_at: driveMeta.takenAt,
      sort_order: 0,
      is_favorite: res.action.is_favorite,
      favorited_at: res.action.favorited_at,
      retouch_note: res.action.retouch_note,
      note_updated_at: res.action.note_updated_at,
    },
    favoriteCount: res.favoriteCount,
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

  const stub = c.env.ALBUM_STATE.getByName(album.id);
  const res = await stub.submitSelection({
    clientName: body.clientName ?? album.client_name ?? "Khách hàng",
    clientMessage: body.clientMessage ?? "",
  });

  if (!res.ok) {
    return c.json({ error: res.error }, res.status);
  }

  // Best-effort D1 status mirror (never fails if D1 daily write quota is temporarily blocked)
  c.executionCtx.waitUntil(
    c.env.DB.prepare(
      `UPDATE albums SET
         status = 'submitted',
         submitted_at = ?,
         submitted_by = ?,
         client_message = ?,
         updated_at = datetime('now')
       WHERE id = ?`
    )
      .bind(res.submitted_at, res.submitted_by, res.client_message, album.id)
      .run()
      .catch(() => null)
  );

  console.log(
    JSON.stringify({
      message: "client submitted photo selection",
      albumId: album.id,
      slug: album.slug,
      favoriteCount: res.favorite_count,
    })
  );

  return c.json(res);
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
      return c.json({ error: "Không tìm thấy ảnh." }, 404);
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
  if (!meta) {
    return c.json({ error: "Không tìm thấy ảnh." }, 404);
  }

  const { key: apiKey } = await resolveGoogleApiKey(c.env, c.env.DB);
  return streamDriveImage(meta.id, apiKey, "original", meta.name, meta.mimeType, true);
});
