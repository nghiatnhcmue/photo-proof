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
  fetchDriveFolderImages,
  fetchDriveFolderMeta,
} from "../lib/gdrive";
import { DEMO_PHOTOS } from "../lib/demo";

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
  cover_photo_id: string | null;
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

async function batchRun(db: D1Database, statements: D1PreparedStatement[]): Promise<void> {
  const chunkSize = 80;
  for (let i = 0; i < statements.length; i += chunkSize) {
    await db.batch(statements.slice(i, i + chunkSize));
  }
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
       (SELECT COUNT(*) FROM photos p WHERE p.album_id = a.id) AS photo_count,
       (SELECT COUNT(*) FROM photos p WHERE p.album_id = a.id AND p.is_favorite = 1) AS favorite_count,
       (SELECT COUNT(*) FROM photos p WHERE p.album_id = a.id AND trim(p.retouch_note) != '') AS note_count,
       (SELECT p.id FROM photos p WHERE p.id = a.cover_photo_id LIMIT 1) AS resolved_cover_id,
       (SELECT p.drive_file_id FROM photos p WHERE p.id = a.cover_photo_id LIMIT 1) AS cover_drive_file_id,
       (SELECT p.source_type FROM photos p WHERE p.id = a.cover_photo_id LIMIT 1) AS cover_source_type,
       (SELECT p.custom_url FROM photos p WHERE p.id = a.cover_photo_id LIMIT 1) AS cover_custom_url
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

  return c.json({ albums: results });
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
          drive_folder_id, drive_folder_url, include_subfolders, cover_photo_id,
          pin_code, allow_download, max_favorites, status, last_synced_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', datetime('now'))`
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
        firstPhotoId,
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
    const images = await fetchDriveFolderImages(folderId, apiKey, Boolean(includeSubfolders));
    if (images.length === 0) {
      return c.json(
        {
          error:
            "Không tìm thấy file ảnh nào trong thư mục Google Drive này. Nếu ảnh nằm trong thư mục con, hãy bật tùy chọn 'Quét cả thư mục con'.",
        },
        400
      );
    }

    const title = body.title?.trim() || meta.name || "Album mới";
    const clientName = body.clientName?.trim() || "";
    const shootDate = body.shootDate?.trim() || "";
    const description = body.description?.trim() || "";
    const baseSlug = slugifyVietnamese(title) || "album";
    const slug = `${baseSlug}-${randomHex(2)}`;
    const firstPhotoId = crypto.randomUUID();
    const normalizedUrl = `https://drive.google.com/drive/folders/${folderId}`;

    const stmts: D1PreparedStatement[] = [
      c.env.DB.prepare(
        `INSERT INTO albums (
          id, slug, title, client_name, shoot_date, description,
          drive_folder_id, drive_folder_url, include_subfolders, cover_photo_id,
          pin_code, allow_download, max_favorites, status, last_synced_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', datetime('now'))`
      ).bind(
        albumId,
        slug,
        title,
        clientName,
        shootDate,
        description,
        folderId,
        normalizedUrl,
        includeSubfolders,
        firstPhotoId,
        pinCode,
        allowDownload,
        maxFavorites
      ),
    ];

    images.forEach((img, idx) => {
      const pid = idx === 0 ? firstPhotoId : crypto.randomUUID();
      stmts.push(
        c.env.DB.prepare(
          `INSERT INTO photos (
            id, album_id, drive_file_id, source_type, name, subfolder,
            mime_type, size_bytes, width, height, taken_at, sort_order
          ) VALUES (?, ?, ?, 'gdrive', ?, ?, ?, ?, ?, ?, ?, ?)`
        ).bind(
          pid,
          albumId,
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

    await batchRun(c.env.DB, stmts);
    console.log(
      JSON.stringify({
        message: "album imported from gdrive",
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

  const [{ results: photos }, { results: submissions }] = await Promise.all([
    c.env.DB.prepare("SELECT * FROM photos WHERE album_id = ? ORDER BY sort_order ASC, name ASC")
      .bind(id)
      .all<PhotoRow>(),
    c.env.DB.prepare(
      "SELECT * FROM submissions WHERE album_id = ? ORDER BY created_at DESC LIMIT 30"
    )
      .bind(id)
      .all<SubmissionRow>(),
  ]);

  return c.json({ album, photos, submissions });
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

  let nextCoverPhotoId = existing.cover_photo_id;
  if (body.cover_photo_id !== undefined) {
    if (body.cover_photo_id === null || body.cover_photo_id === "") {
      nextCoverPhotoId = null;
    } else {
      const checkPhoto = await c.env.DB.prepare(
        "SELECT id FROM photos WHERE id = ? AND album_id = ?"
      )
        .bind(body.cover_photo_id, id)
        .first<{ id: string }>();
      if (checkPhoto) {
        nextCoverPhotoId = checkPhoto.id;
      }
    }
  }

  await c.env.DB.prepare(
    `UPDATE albums SET
       title = ?, client_name = ?, shoot_date = ?, description = ?,
       pin_code = ?, allow_download = ?, max_favorites = ?, is_locked = ?,
       status = ?, cover_photo_id = ?, include_subfolders = ?, updated_at = datetime('now')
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
      nextIncludeSubfolders,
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

  const { key: apiKey } = await resolveGoogleApiKey(c.env, c.env.DB);
  if (!apiKey) {
    return c.json(
      { error: "Chưa cấu hình Google API Key. Vui lòng vào Cài đặt để thêm key." },
      400
    );
  }

  try {
    const remoteImages = await fetchDriveFolderImages(
      album.drive_folder_id,
      apiKey,
      Boolean(album.include_subfolders)
    );
    const { results: existingPhotos } = await c.env.DB.prepare(
      "SELECT id, drive_file_id FROM photos WHERE album_id = ?"
    )
      .bind(id)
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
      // Preserve is_favorite, favorited_at, retouch_note, note_updated_at on conflict
      stmts.push(
        c.env.DB.prepare(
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
          id,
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
        stmts.push(c.env.DB.prepare("DELETE FROM photos WHERE id = ?").bind(old.id));
      }
    }

    await batchRun(c.env.DB, stmts);

    // Ensure cover_photo_id still points to a valid photo
    let nextCoverId = album.cover_photo_id;
    if (nextCoverId) {
      const check = await c.env.DB.prepare("SELECT id FROM photos WHERE id = ? AND album_id = ?")
        .bind(nextCoverId, id)
        .first<{ id: string }>();
      if (!check) nextCoverId = null;
    }
    if (!nextCoverId) {
      const first = await c.env.DB.prepare(
        "SELECT id FROM photos WHERE album_id = ? ORDER BY sort_order ASC LIMIT 1"
      )
        .bind(id)
        .first<{ id: string }>();
      nextCoverId = first?.id ?? null;
    }

    await c.env.DB.prepare(
      "UPDATE albums SET cover_photo_id = ?, last_synced_at = datetime('now'), updated_at = datetime('now') WHERE id = ?"
    )
      .bind(nextCoverId, id)
      .run();

    return c.json({ added, updated, removed, total: remoteImages.length });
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

  const query =
    scope === "all"
      ? "SELECT * FROM photos WHERE album_id = ? ORDER BY sort_order ASC, name ASC"
      : "SELECT * FROM photos WHERE album_id = ? AND is_favorite = 1 ORDER BY sort_order ASC, name ASC";
  const { results: photos } = await c.env.DB.prepare(query).bind(id).all<PhotoRow>();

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
