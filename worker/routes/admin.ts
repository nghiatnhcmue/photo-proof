import { Hono } from "hono";
import {
  clearCookieHeader,
  getCookie,
  hashPassword,
  randomHex,
  setCookieHeader,
  signSession,
  slugifyVietnamese,
  verifySession,
} from "../lib/crypto";
import {
  deleteSetting,
  getSessionSecret,
  getSettingsMap,
  getStudioInfo,
  isUsingDefaultPassword,
  maskSecret,
  resolveGoogleApiKey,
  upsertSetting,
  verifyAdminPassword,
} from "../lib/settings";
import {
  buildContentDisposition,
  DriveError,
  extractDriveFolderId,
  fetchDriveFolderMeta,
} from "../lib/gdrive";
import { DEMO_PHOTOS } from "../lib/demo";
import {
  batchRun,
  getCachedDriveImages,
  mergeDrivePhotosWithActions,
  syncAlbumSummaryIfChanged,
} from "../lib/driveCache";

export const ADMIN_COOKIE_NAME = "pp_admin";
const ADMIN_SESSION_TTL = 60 * 60 * 24 * 7; // 7 days

interface AlbumRow {
  id: string;
  slug: string;
  title: string;
  client_name: string;
  shoot_date: string;
  description: string;
  drive_folder_id: string;
  drive_folder_url: string;
  include_subfolders: number;
  auto_sync: number;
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
  last_synced_at: string | null;
  created_at: string;
  updated_at: string;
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
  created_at: string;
}

interface SubmissionRow {
  id: string;
  album_id: string;
  client_name: string;
  client_message: string;
  favorite_count: number;
  photo_names_json: string;
  created_at: string;
}

export async function isAdminAuthenticated(request: Request, env: Env): Promise<boolean> {
  const token = getCookie(request, ADMIN_COOKIE_NAME);
  if (!token) return false;
  const payload = await verifySession(token, getSessionSecret(env));
  return payload?.role === "admin";
}

function escapeCsvCell(val: string | number): string {
  const str = String(val ?? "");
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function stripExtension(filename: string): string {
  const lastDot = filename.lastIndexOf(".");
  if (lastDot <= 0) return filename;
  return filename.slice(0, lastDot);
}

export const adminRoutes = new Hono<{ Bindings: Env }>();

adminRoutes.get("/me", async (c) => {
  const authenticated = await isAdminAuthenticated(c.req.raw, c.env);
  const studio = await getStudioInfo(c.env.DB);
  const apiKeyInfo = await resolveGoogleApiKey(c.env, c.env.DB);
  const defaultPassword = await isUsingDefaultPassword(c.env, c.env.DB);
  return c.json({
    authenticated,
    studioName: studio.studioName,
    studioTagline: studio.studioTagline,
    hasGoogleApiKey: Boolean(apiKeyInfo.key),
    googleApiKeySource: apiKeyInfo.source,
    isDefaultPassword: defaultPassword,
  });
});

adminRoutes.post("/login", async (c) => {
  let body: { password?: string };
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: "Dữ liệu đăng nhập không hợp lệ." }, 400);
  }
  const password = typeof body.password === "string" ? body.password : "";
  if (!password) {
    return c.json({ error: "Vui lòng nhập mật khẩu quản trị." }, 400);
  }
  const ok = await verifyAdminPassword(password, c.env, c.env.DB);
  if (!ok) {
    return c.json({ error: "Mật khẩu không đúng. Vui lòng thử lại." }, 401);
  }
  const token = await signSession({ role: "admin" }, getSessionSecret(c.env), ADMIN_SESSION_TTL);
  c.header("Set-Cookie", setCookieHeader(c.req.raw, ADMIN_COOKIE_NAME, token, ADMIN_SESSION_TTL));
  return c.json({ ok: true });
});

adminRoutes.post("/logout", (c) => {
  c.header("Set-Cookie", clearCookieHeader(c.req.raw, ADMIN_COOKIE_NAME));
  return c.json({ ok: true });
});

// Middleware protecting all following /api/admin/* endpoints
adminRoutes.use("/*", async (c, next) => {
  const path = new URL(c.req.url).pathname;
  if (
    path.endsWith("/login") ||
    path.endsWith("/logout") ||
    path.endsWith("/me")
  ) {
    return next();
  }
  const ok = await isAdminAuthenticated(c.req.raw, c.env);
  if (!ok) {
    return c.json({ error: "Chưa đăng nhập quản trị." }, 401);
  }
  return next();
});

adminRoutes.get("/settings", async (c) => {
  const settings = await getSettingsMap(c.env.DB);
  const apiKeyInfo = await resolveGoogleApiKey(c.env, c.env.DB);
  const defaultPassword = await isUsingDefaultPassword(c.env, c.env.DB);
  return c.json({
    studioName: settings.studio_name?.trim() || "LumiProof Studio",
    studioTagline:
      settings.studio_tagline?.trim() || "Không gian xem & chọn ảnh riêng tư cho khách hàng",
    hasGoogleApiKey: Boolean(apiKeyInfo.key),
    googleApiKeySource: apiKeyInfo.source,
    googleApiKeyMasked: maskSecret(apiKeyInfo.key),
    isDefaultPassword: defaultPassword,
  });
});

adminRoutes.put("/settings", async (c) => {
  let body: {
    studioName?: string;
    studioTagline?: string;
    googleApiKey?: string;
    clearGoogleApiKey?: boolean;
    currentPassword?: string;
    newPassword?: string;
  };
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: "Dữ liệu không hợp lệ." }, 400);
  }

  if (typeof body.studioName === "string") {
    await upsertSetting(c.env.DB, "studio_name", body.studioName.trim().slice(0, 80));
  }
  if (typeof body.studioTagline === "string") {
    await upsertSetting(c.env.DB, "studio_tagline", body.studioTagline.trim().slice(0, 160));
  }
  if (body.clearGoogleApiKey) {
    await deleteSetting(c.env.DB, "google_api_key");
  } else if (typeof body.googleApiKey === "string" && body.googleApiKey.trim()) {
    await upsertSetting(c.env.DB, "google_api_key", body.googleApiKey.trim());
  }

  if (typeof body.newPassword === "string" && body.newPassword.trim()) {
    if (body.newPassword.trim().length < 6) {
      return c.json({ error: "Mật khẩu mới phải có ít nhất 6 ký tự." }, 400);
    }
    const current = typeof body.currentPassword === "string" ? body.currentPassword : "";
    const valid = await verifyAdminPassword(current, c.env, c.env.DB);
    if (!valid) {
      return c.json({ error: "Mật khẩu hiện tại không đúng." }, 400);
    }
    const hashed = await hashPassword(body.newPassword.trim());
    await upsertSetting(c.env.DB, "admin_password_hash", hashed);
  }

  const apiKeyInfo = await resolveGoogleApiKey(c.env, c.env.DB);
  const studio = await getStudioInfo(c.env.DB);
  const defaultPassword = await isUsingDefaultPassword(c.env, c.env.DB);
  return c.json({
    studioName: studio.studioName,
    studioTagline: studio.studioTagline,
    hasGoogleApiKey: Boolean(apiKeyInfo.key),
    googleApiKeySource: apiKeyInfo.source,
    googleApiKeyMasked: maskSecret(apiKeyInfo.key),
    isDefaultPassword: defaultPassword,
  });
});

adminRoutes.get("/albums", async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT
       a.*,
       CASE
         WHEN a.drive_folder_id = 'DEMO_FOLDER' THEN (SELECT COUNT(*) FROM photos p WHERE p.album_id = a.id)
         ELSE a.cached_photo_count
       END AS photo_count,
       (SELECT COUNT(*) FROM photos p WHERE p.album_id = a.id AND p.is_favorite = 1) AS favorite_count,
       (SELECT COUNT(*) FROM photos p WHERE p.album_id = a.id AND trim(p.retouch_note) != '') AS note_count,
       CASE
         WHEN a.drive_folder_id = 'DEMO_FOLDER' THEN (SELECT p.id FROM photos p WHERE p.id = a.cover_photo_id LIMIT 1)
         ELSE NULLIF(a.cover_drive_file_id, '')
       END AS resolved_cover_id,
       CASE
         WHEN a.drive_folder_id = 'DEMO_FOLDER' THEN (SELECT p.drive_file_id FROM photos p WHERE p.id = a.cover_photo_id LIMIT 1)
         ELSE NULLIF(a.cover_drive_file_id, '')
       END AS cover_drive_file_id,
       CASE
         WHEN a.drive_folder_id = 'DEMO_FOLDER' THEN 'demo'
         ELSE 'gdrive'
       END AS cover_source_type,
       CASE
         WHEN a.drive_folder_id = 'DEMO_FOLDER' THEN (SELECT p.custom_url FROM photos p WHERE p.id = a.cover_photo_id LIMIT 1)
         ELSE NULL
       END AS cover_custom_url
     FROM albums a
     ORDER BY a.created_at DESC`
  ).all<
    AlbumRow & {
      photo_count: number;
      favorite_count: number;
      note_count: number;
      resolved_cover_id: string | null;
      cover_drive_file_id: string | null;
      cover_source_type: string | null;
      cover_custom_url: string | null;
    }
  >();

  const albumsWithDO = await Promise.all(
    results.map(async (alb) => {
      const summary = await c.env.ALBUM_STATE.getByName(alb.id).getSummary();
      return {
        ...alb,
        favorite_count: Math.max(alb.favorite_count || 0, summary.favoriteCount),
        note_count: Math.max(alb.note_count || 0, summary.noteCount),
        status: summary.status || alb.status,
        submitted_at: summary.submittedAt || alb.submitted_at,
        submitted_by: summary.submittedBy || alb.submitted_by,
        client_message: summary.clientMessage || alb.client_message,
      };
    })
  );

  return c.json({ albums: albumsWithDO });
});

adminRoutes.post("/albums", async (c) => {
  let body: {
    mode?: "gdrive" | "demo";
    driveUrl?: string;
    title?: string;
    clientName?: string;
    shootDate?: string;
    description?: string;
    includeSubfolders?: boolean;
    autoSync?: boolean;
    pinCode?: string;
    allowDownload?: boolean;
    maxFavorites?: number | null;
  };
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: "Dữ liệu tạo album không hợp lệ." }, 400);
  }

  const mode = body.mode === "demo" ? "demo" : "gdrive";
  const albumId = crypto.randomUUID();
  const pinCode = (body.pinCode ?? "").trim().slice(0, 20);
  const allowDownload = body.allowDownload === false ? 0 : 1;
  const maxFavorites =
    typeof body.maxFavorites === "number" && body.maxFavorites > 0
      ? Math.floor(body.maxFavorites)
      : null;
  const includeSubfolders = body.includeSubfolders ? 1 : 0;
  const autoSync = body.autoSync === false ? 0 : mode === "gdrive" ? 1 : 0;

  if (mode === "demo") {
    const title = body.title?.trim() || "Album Mẫu — Minh & Trang Wedding";
    const clientName = body.clientName?.trim() || "Minh & Trang";
    const shootDate = body.shootDate?.trim() || new Date().toISOString().slice(0, 10);
    const description =
      body.description?.trim() ||
      "Bộ ảnh mẫu để trải nghiệm toàn bộ quy trình: xem ảnh, thả tim, ghi chú sửa ảnh, gửi danh sách chọn và tải ảnh ZIP.";
    const baseSlug = slugifyVietnamese(title) || "album-mau";
    const slug = `${baseSlug}-${randomHex(2)}`;
    const firstPhotoId = crypto.randomUUID();

    const stmts: D1PreparedStatement[] = [
      c.env.DB.prepare(
        `INSERT INTO albums (
          id, slug, title, client_name, shoot_date, description,
          drive_folder_id, drive_folder_url, include_subfolders, auto_sync,
          cover_photo_id, cover_drive_file_id, cached_photo_count,
          pin_code, allow_download, max_favorites, status, last_synced_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', datetime('now'))`
      ).bind(
        albumId,
        slug,
        title,
        clientName,
        shootDate,
        description,
        "DEMO_FOLDER",
        "",
        1,
        0,
        firstPhotoId,
        DEMO_PHOTOS[0].driveFileId,
        DEMO_PHOTOS.length,
        pinCode,
        allowDownload,
        maxFavorites
      ),
    ];

    DEMO_PHOTOS.forEach((p, idx) => {
      const pid = idx === 0 ? firstPhotoId : crypto.randomUUID();
      stmts.push(
        c.env.DB.prepare(
          `INSERT INTO photos (
            id, album_id, drive_file_id, source_type, custom_url, name, subfolder,
            mime_type, size_bytes, width, height, sort_order
          ) VALUES (?, ?, ?, 'demo', ?, ?, ?, 'image/jpeg', ?, ?, ?, ?)`
        ).bind(pid, albumId, p.driveFileId, p.url, p.name, p.subfolder, p.sizeBytes, p.width, p.height, idx)
      );
    });

    await batchRun(c.env.DB, stmts);
    const album = await c.env.DB.prepare("SELECT * FROM albums WHERE id = ?")
      .bind(albumId)
      .first<AlbumRow>();
    return c.json({ album, photoCount: DEMO_PHOTOS.length }, 201);
  }

  // Google Drive import mode
  const driveUrl = (body.driveUrl ?? "").trim();
  const folderId = extractDriveFolderId(driveUrl);
  if (!folderId) {
    return c.json(
      {
        error:
          "Link Google Drive không hợp lệ. Vui lòng dán link thư mục dạng https://drive.google.com/drive/folders/...",
      },
      400
    );
  }

  const { key: apiKey } = await resolveGoogleApiKey(c.env, c.env.DB);
  if (!apiKey) {
    return c.json(
      {
        error:
          "Chưa cấu hình Google API Key. Vui lòng vào mục 'Cài đặt' để dán Google API Key (miễn phí), hoặc tạo Album Mẫu (Demo) để dùng thử ngay.",
      },
      400
    );
  }

  try {
    const meta = await fetchDriveFolderMeta(folderId, apiKey);
    const { images } = await getCachedDriveImages(c.env, folderId, Boolean(includeSubfolders), {
      forceRefresh: true,
    });

    const title = body.title?.trim() || meta.name || "Album mới";
    const clientName = body.clientName?.trim() || "";
    const shootDate = body.shootDate?.trim() || "";
    const description = body.description?.trim() || "";
    const baseSlug = slugifyVietnamese(title) || "album";
    const slug = `${baseSlug}-${randomHex(2)}`;
    const firstDriveId = images[0]?.id ?? "";
    const normalizedUrl = `https://drive.google.com/drive/folders/${folderId}`;

    // Drive-First: insert ONLY 1 row into albums (0 rows into photos!)
    await c.env.DB.prepare(
      `INSERT INTO albums (
        id, slug, title, client_name, shoot_date, description,
        drive_folder_id, drive_folder_url, include_subfolders, auto_sync,
        cover_photo_id, cover_drive_file_id, cached_photo_count,
        pin_code, allow_download, max_favorites, status, last_synced_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', datetime('now'))`
    )
      .bind(
        albumId,
        slug,
        title,
        clientName,
        shootDate,
        description,
        folderId,
        normalizedUrl,
        includeSubfolders,
        autoSync,
        firstDriveId || null,
        firstDriveId,
        images.length,
        pinCode,
        allowDownload,
        maxFavorites
      )
      .run();

    console.log(
      JSON.stringify({
        message: "drive-first album created",
        albumId,
        folderId,
        photoCount: images.length,
      })
    );

    const album = await c.env.DB.prepare("SELECT * FROM albums WHERE id = ?")
      .bind(albumId)
      .first<AlbumRow>();
    return c.json({ album, photoCount: images.length }, 201);
  } catch (err) {
    if (err instanceof DriveError) {
      return c.json({ error: err.message }, err.status as 400 | 403 | 404 | 429 | 502);
    }
    throw err;
  }
});

adminRoutes.get("/albums/:id", async (c) => {
  const id = c.req.param("id");
  const album = await c.env.DB.prepare("SELECT * FROM albums WHERE id = ?")
    .bind(id)
    .first<AlbumRow>();
  if (!album) {
    return c.json({ error: "Không tìm thấy album." }, 404);
  }

  const stub = c.env.ALBUM_STATE.getByName(id);
  const [{ results: d1Submissions }, doActions, doSummary, doSubmissions] = await Promise.all([
    c.env.DB.prepare(
      "SELECT * FROM submissions WHERE album_id = ? ORDER BY created_at DESC LIMIT 30"
    )
      .bind(id)
      .all<SubmissionRow>(),
    stub.getAllActions(),
    stub.getSummary(),
    stub.getSubmissions(),
  ]);

  const mergedSubsMap = new Map<string, SubmissionRow>();
  for (const s of doSubmissions) {
    mergedSubsMap.set(s.id, { ...s, album_id: id });
  }
  for (const s of d1Submissions) {
    if (!mergedSubsMap.has(s.id)) mergedSubsMap.set(s.id, s);
  }
  const submissions = Array.from(mergedSubsMap.values()).sort((a, b) =>
    b.created_at.localeCompare(a.created_at)
  );

  const albumOut: AlbumRow = {
    ...album,
    status: doSummary.status || album.status,
    submitted_at: doSummary.submittedAt || album.submitted_at,
    submitted_by: doSummary.submittedBy || album.submitted_by,
    client_message: doSummary.clientMessage || album.client_message,
  };

  if (album.drive_folder_id === "DEMO_FOLDER") {
    const { results: d1Photos } = await c.env.DB.prepare(
      "SELECT * FROM photos WHERE album_id = ? ORDER BY sort_order ASC, name ASC"
    )
      .bind(id)
      .all<PhotoRow>();
    const actionMap = new Map(doActions.map((a) => [a.photo_key, a]));
    const photos = d1Photos.map((p) => {
      const act = actionMap.get(p.id);
      if (!act) return p;
      return {
        ...p,
        is_favorite: act.is_favorite,
        favorited_at: act.favorited_at,
        retouch_note: act.retouch_note,
        note_updated_at: act.note_updated_at,
      };
    });
    return c.json({ album: albumOut, photos, submissions });
  }

  let photos;
  let coverId: string | null = album.cover_drive_file_id || null;
  try {
    const { images } = await getCachedDriveImages(
      c.env,
      album.drive_folder_id,
      Boolean(album.include_subfolders),
      { signal: AbortSignal.timeout(8000) }
    );
    photos = mergeDrivePhotosWithActions(images, doActions);
    if (!coverId && images[0]?.id) coverId = images[0].id;
    c.executionCtx.waitUntil(syncAlbumSummaryIfChanged(c.env.DB, album, images));
  } catch {
    // Graceful fallback: still display saved favorites/notes so admin can inspect/export
    photos = doActions.map((act, idx) => ({
      id: act.drive_file_id,
      drive_file_id: act.drive_file_id,
      source_type: "gdrive" as const,
      custom_url: null,
      name: act.name,
      subfolder: act.subfolder,
      mime_type: act.mime_type || "image/jpeg",
      size_bytes: act.size_bytes || 0,
      width: act.width || 0,
      height: act.height || 0,
      taken_at: act.taken_at ?? null,
      sort_order: idx,
      is_favorite: act.is_favorite,
      favorited_at: act.favorited_at,
      retouch_note: act.retouch_note,
      note_updated_at: act.note_updated_at,
    }));
  }

  return c.json({
    album: { ...albumOut, cover_photo_id: coverId },
    photos,
    submissions,
  });
});

adminRoutes.patch("/albums/:id", async (c) => {
  const id = c.req.param("id");
  const existing = await c.env.DB.prepare("SELECT * FROM albums WHERE id = ?")
    .bind(id)
    .first<AlbumRow>();
  if (!existing) {
    return c.json({ error: "Không tìm thấy album." }, 404);
  }

  let body: {
    title?: string;
    client_name?: string;
    shoot_date?: string;
    description?: string;
    pin_code?: string;
    allow_download?: boolean | number;
    max_favorites?: number | null;
    is_locked?: boolean | number;
    status?: string;
    cover_photo_id?: string | null;
    include_subfolders?: boolean | number;
    auto_sync?: boolean | number;
    drive_folder_url?: string;
  };
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: "Dữ liệu cập nhật không hợp lệ." }, 400);
  }

  const allowedStatuses = new Set(["open", "submitted", "retouching", "done"]);
  const nextTitle =
    typeof body.title === "string" && body.title.trim() ? body.title.trim() : existing.title;
  const nextClientName =
    typeof body.client_name === "string" ? body.client_name.trim() : existing.client_name;
  const nextShootDate =
    typeof body.shoot_date === "string" ? body.shoot_date.trim() : existing.shoot_date;
  const nextDescription =
    typeof body.description === "string" ? body.description.trim() : existing.description;
  const nextPinCode =
    typeof body.pin_code === "string" ? body.pin_code.trim().slice(0, 20) : existing.pin_code;
  const nextAllowDownload =
    body.allow_download !== undefined ? (body.allow_download ? 1 : 0) : existing.allow_download;
  const nextIsLocked =
    body.is_locked !== undefined ? (body.is_locked ? 1 : 0) : existing.is_locked;
  const nextIncludeSubfolders =
    body.include_subfolders !== undefined
      ? body.include_subfolders
        ? 1
        : 0
      : existing.include_subfolders;
  const nextAutoSync =
    body.auto_sync !== undefined ? (body.auto_sync ? 1 : 0) : existing.auto_sync;

  let nextDriveFolderId = existing.drive_folder_id;
  let nextDriveFolderUrl = existing.drive_folder_url;
  let nextCoverDriveFileId = existing.cover_drive_file_id;
  let nextCachedPhotoCount = existing.cached_photo_count;
  let folderChanged = false;
  if (
    typeof body.drive_folder_url === "string" &&
    existing.drive_folder_id !== "DEMO_FOLDER" &&
    body.drive_folder_url.trim() !== existing.drive_folder_url
  ) {
    const newFolderId = extractDriveFolderId(body.drive_folder_url);
    if (!newFolderId) {
      return c.json(
        {
          error:
            "Link thư mục Google Drive mới không hợp lệ. Vui lòng dán link dạng https://drive.google.com/drive/folders/...",
        },
        400
      );
    }
    nextDriveFolderId = newFolderId;
    nextDriveFolderUrl = `https://drive.google.com/drive/folders/${newFolderId}`;
    nextCoverDriveFileId = "";
    nextCachedPhotoCount = 0;
    folderChanged = true;
  }
  const nextMaxFavorites =
    body.max_favorites !== undefined
      ? body.max_favorites && body.max_favorites > 0
        ? Math.floor(body.max_favorites)
        : null
      : existing.max_favorites;
  const nextStatus =
    typeof body.status === "string" && allowedStatuses.has(body.status)
      ? body.status
      : existing.status;

  let nextCoverPhotoId = folderChanged ? null : existing.cover_photo_id;
  if (body.cover_photo_id !== undefined) {
    if (body.cover_photo_id === null || body.cover_photo_id === "") {
      nextCoverPhotoId = null;
      nextCoverDriveFileId = "";
    } else if (existing.drive_folder_id === "DEMO_FOLDER") {
      const checkPhoto = await c.env.DB.prepare(
        "SELECT id, drive_file_id FROM photos WHERE id = ? AND album_id = ?"
      )
        .bind(body.cover_photo_id, id)
        .first<{ id: string; drive_file_id: string }>();
      if (checkPhoto) {
        nextCoverPhotoId = checkPhoto.id;
        nextCoverDriveFileId = checkPhoto.drive_file_id;
      }
    } else {
      nextCoverPhotoId = body.cover_photo_id;
      nextCoverDriveFileId = body.cover_photo_id;
    }
  }

  await c.env.DB.prepare(
    `UPDATE albums SET
       title = ?, client_name = ?, shoot_date = ?, description = ?,
       pin_code = ?, allow_download = ?, max_favorites = ?, is_locked = ?,
       status = ?, cover_photo_id = ?, cover_drive_file_id = ?, cached_photo_count = ?,
       include_subfolders = ?, auto_sync = ?,
       drive_folder_id = ?, drive_folder_url = ?, updated_at = datetime('now')
     WHERE id = ?`
  )
    .bind(
      nextTitle,
      nextClientName,
      nextShootDate,
      nextDescription,
      nextPinCode,
      nextAllowDownload,
      nextMaxFavorites,
      nextIsLocked,
      nextStatus,
      nextCoverPhotoId,
      nextCoverDriveFileId,
      nextCachedPhotoCount,
      nextIncludeSubfolders,
      nextAutoSync,
      nextDriveFolderId,
      nextDriveFolderUrl,
      id
    )
    .run();

  const updated = await c.env.DB.prepare("SELECT * FROM albums WHERE id = ?")
    .bind(id)
    .first<AlbumRow>();
  return c.json({ album: updated });
});

adminRoutes.post("/albums/:id/sync", async (c) => {
  const id = c.req.param("id");
  const album = await c.env.DB.prepare("SELECT * FROM albums WHERE id = ?")
    .bind(id)
    .first<AlbumRow>();
  if (!album) {
    return c.json({ error: "Không tìm thấy album." }, 404);
  }
  if (album.drive_folder_id === "DEMO_FOLDER") {
    return c.json({ error: "Album mẫu (Demo) không cần đồng bộ Google Drive." }, 400);
  }

  try {
    const { images } = await getCachedDriveImages(
      c.env,
      album.drive_folder_id,
      Boolean(album.include_subfolders),
      { forceRefresh: true }
    );
    // Best-effort D1 summary update (still succeeds even if D1 writes are paused)
    c.executionCtx.waitUntil(
      syncAlbumSummaryIfChanged(c.env.DB, album, images).catch(() => false)
    );

    const prevCount = album.cached_photo_count ?? 0;
    return c.json({
      added: Math.max(0, images.length - prevCount),
      updated: 0,
      removed: Math.max(0, prevCount - images.length),
      total: images.length,
    });
  } catch (err) {
    if (err instanceof DriveError) {
      return c.json({ error: err.message }, err.status as 400 | 403 | 404 | 429 | 502);
    }
    throw err;
  }
});

adminRoutes.delete("/albums/:id", async (c) => {
  const id = c.req.param("id");
  const existing = await c.env.DB.prepare("SELECT id FROM albums WHERE id = ?")
    .bind(id)
    .first<{ id: string }>();
  if (!existing) {
    return c.json({ error: "Không tìm thấy album." }, 404);
  }
  await c.env.ALBUM_STATE.getByName(id).clearAll();
  await c.env.DB.batch([
    c.env.DB.prepare("DELETE FROM submissions WHERE album_id = ?").bind(id),
    c.env.DB.prepare("DELETE FROM photos WHERE album_id = ?").bind(id),
    c.env.DB.prepare("DELETE FROM albums WHERE id = ?").bind(id),
  ]);
  return c.json({ ok: true });
});

adminRoutes.get("/albums/:id/export", async (c) => {
  const id = c.req.param("id");
  const format = (c.req.query("format") || "lightroom").toLowerCase();
  const scope = (c.req.query("scope") || "favorites").toLowerCase();

  const album = await c.env.DB.prepare("SELECT * FROM albums WHERE id = ?")
    .bind(id)
    .first<AlbumRow>();
  if (!album) {
    return c.json({ error: "Không tìm thấy album." }, 404);
  }

  const stub = c.env.ALBUM_STATE.getByName(id);
  let photos: Array<{
    name: string;
    subfolder: string;
    is_favorite: number;
    retouch_note: string;
    source_type: string;
    custom_url: string | null;
    drive_file_id: string;
  }>;

  if (scope === "favorites") {
    const doFavs = await stub.getFavorites();
    if (doFavs.length > 0) {
      photos = doFavs.map((f) => ({
        name: f.name,
        subfolder: f.subfolder,
        is_favorite: f.is_favorite,
        retouch_note: f.retouch_note,
        source_type: album.drive_folder_id === "DEMO_FOLDER" ? "demo" : "gdrive",
        custom_url: null,
        drive_file_id: f.drive_file_id,
      }));
    } else {
      const res = await c.env.DB.prepare(
        "SELECT * FROM photos WHERE album_id = ? AND is_favorite = 1 ORDER BY subfolder ASC, name ASC"
      )
        .bind(id)
        .all<PhotoRow>();
      photos = res.results;
    }
  } else if (album.drive_folder_id !== "DEMO_FOLDER") {
    const [{ images }, doActions] = await Promise.all([
      getCachedDriveImages(c.env, album.drive_folder_id, Boolean(album.include_subfolders)),
      stub.getAllActions(),
    ]);
    photos = mergeDrivePhotosWithActions(images, doActions);
  } else {
    const [d1Res, doActions] = await Promise.all([
      c.env.DB.prepare("SELECT * FROM photos WHERE album_id = ? ORDER BY sort_order ASC, name ASC")
        .bind(id)
        .all<PhotoRow>(),
      stub.getAllActions(),
    ]);
    const actMap = new Map(doActions.map((a) => [a.photo_key, a]));
    photos = d1Res.results.map((p) => {
      const act = actMap.get(p.id);
      return act
        ? { ...p, is_favorite: act.is_favorite, retouch_note: act.retouch_note }
        : p;
    });
  }

  const filenames = photos.map((p) => p.name);
  const withoutExtList = photos.map((p) => stripExtension(p.name));

  if (format === "lightroom") {
    return c.json({
      count: photos.length,
      filenames,
      withExt: filenames.join(", "),
      withoutExt: withoutExtList.join(", "),
      windowsSearch: withoutExtList.map((n) => `"${n}"`).join(" OR "),
    });
  }

  if (format === "csv") {
    const header = ["STT", "Tên file", "Thư mục", "Đã tim", "Ghi chú chỉnh sửa", "Link Drive"].join(
      ","
    );
    const lines = photos.map((p, idx) => {
      const driveLink =
        p.source_type === "demo"
          ? p.custom_url || ""
          : `https://drive.google.com/file/d/${p.drive_file_id}/view`;
      return [
        idx + 1,
        escapeCsvCell(p.name),
        escapeCsvCell(p.subfolder),
        p.is_favorite ? "Có" : "Không",
        escapeCsvCell(p.retouch_note),
        escapeCsvCell(driveLink),
      ].join(",");
    });
    const csv = `\uFEFF${header}\r\n${lines.join("\r\n")}\r\n`;
    const fileLabel = scope === "all" ? "tat-ca" : "da-tim";
    return new Response(csv, {
      status: 200,
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": buildContentDisposition(`${album.slug}-${fileLabel}.csv`, true),
      },
    });
  }

  if (format === "txt") {
    const lines: string[] = [
      `DANH SÁCH ẢNH CẦN CHỈNH SỬA — ${album.title}`,
      `Khách hàng: ${album.client_name || album.submitted_by || "Chưa cập nhật"}`,
      `Ngày chụp: ${album.shoot_date || "—"}`,
      `Tổng số ảnh: ${photos.length}`,
    ];
    if (album.submitted_at) {
      lines.push(`Gửi chọn lúc: ${album.submitted_at}`);
    }
    if (album.client_message) {
      lines.push(`Lời nhắn khách hàng: ${album.client_message}`);
    }
    lines.push("", "----------------------------------------", "");
    photos.forEach((p, idx) => {
      const folderTag = p.subfolder ? ` [${p.subfolder}]` : "";
      const note = p.retouch_note.trim() ? `\n   → Ghi chú sửa: ${p.retouch_note.trim()}` : "";
      lines.push(`${idx + 1}. ${p.name}${folderTag}${note}`);
    });
    lines.push(
      "",
      "----------------------------------------",
      "Copy lọc Lightroom (có đuôi):",
      filenames.join(", "),
      "",
      "Copy lọc Lightroom / RAW (không đuôi):",
      withoutExtList.join(", "),
      "",
      "Copy tìm kiếm Windows Explorer:",
      withoutExtList.map((n) => `"${n}"`).join(" OR ")
    );
    const txt = `\uFEFF${lines.join("\r\n")}\r\n`;
    const fileLabel = scope === "all" ? "tat-ca" : "da-tim";
    return new Response(txt, {
      status: 200,
      headers: {
        "Content-Type": "text/plain; charset=utf-8",
        "Content-Disposition": buildContentDisposition(`${album.slug}-${fileLabel}.txt`, true),
      },
    });
  }

  return c.json({ error: "Định dạng xuất không được hỗ trợ." }, 400);
});
