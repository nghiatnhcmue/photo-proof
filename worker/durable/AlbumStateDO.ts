import { DurableObject } from "cloudflare:workers";

export interface DOActionRow {
  photo_key: string;
  drive_file_id: string;
  name: string;
  subfolder: string;
  mime_type: string;
  size_bytes: number;
  width: number;
  height: number;
  taken_at: string | null;
  is_favorite: number;
  favorited_at: string | null;
  retouch_note: string;
  note_updated_at: string | null;
}

export interface DOSubmissionRow {
  id: string;
  client_name: string;
  client_message: string;
  favorite_count: number;
  photo_names_json: string;
  created_at: string;
}

export interface DOAlbumSummary {
  favoriteCount: number;
  noteCount: number;
  status: string | null;
  submittedAt: string | null;
  submittedBy: string;
  clientMessage: string;
}

export interface UpdateActionInput {
  photoKey: string;
  driveFileId: string;
  name: string;
  subfolder: string;
  mimeType: string;
  sizeBytes: number;
  width: number;
  height: number;
  takenAt: string | null;
  isFavorite?: boolean;
  retouchNote?: string;
  maxFavorites: number | null;
}

export type UpdateActionResult =
  | {
      ok: true;
      action: DOActionRow;
      favoriteCount: number;
    }
  | {
      ok: false;
      status: 409;
      error: string;
    };

export type SubmitSelectionResult =
  | {
      ok: true;
      status: "submitted";
      submitted_at: string;
      submitted_by: string;
      client_message: string;
      favorite_count: number;
    }
  | {
      ok: false;
      status: 400;
      error: string;
    };

/**
 * Per-album SQLite-backed Durable Object storing client hearts/favorites,
 * retouch notes, and submission history independently of D1's daily write quota.
 */
export class AlbumStateDO extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.blockConcurrencyWhile(async () => {
      this.ctx.storage.sql.exec(`
        CREATE TABLE IF NOT EXISTS photo_actions (
          photo_key TEXT PRIMARY KEY,
          drive_file_id TEXT NOT NULL,
          name TEXT NOT NULL,
          subfolder TEXT NOT NULL DEFAULT '',
          mime_type TEXT NOT NULL DEFAULT 'image/jpeg',
          size_bytes INTEGER NOT NULL DEFAULT 0,
          width INTEGER NOT NULL DEFAULT 0,
          height INTEGER NOT NULL DEFAULT 0,
          taken_at TEXT,
          is_favorite INTEGER NOT NULL DEFAULT 0,
          favorited_at TEXT,
          retouch_note TEXT NOT NULL DEFAULT '',
          note_updated_at TEXT
        );

        CREATE TABLE IF NOT EXISTS submissions (
          id TEXT PRIMARY KEY,
          client_name TEXT NOT NULL,
          client_message TEXT NOT NULL DEFAULT '',
          favorite_count INTEGER NOT NULL DEFAULT 0,
          photo_names_json TEXT NOT NULL,
          created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS album_meta (
          id INTEGER PRIMARY KEY CHECK (id = 1),
          status TEXT,
          submitted_at TEXT,
          submitted_by TEXT NOT NULL DEFAULT '',
          client_message TEXT NOT NULL DEFAULT ''
        );
      `);
    });
  }

  getAllActions(): DOActionRow[] {
    return this.ctx.storage.sql
      .exec<Record<string, SqlStorageValue>>(
        "SELECT * FROM photo_actions ORDER BY subfolder ASC, name ASC"
      )
      .toArray() as unknown as DOActionRow[];
  }

  getFavorites(): DOActionRow[] {
    return this.ctx.storage.sql
      .exec<Record<string, SqlStorageValue>>(
        "SELECT * FROM photo_actions WHERE is_favorite = 1 ORDER BY subfolder ASC, name ASC"
      )
      .toArray() as unknown as DOActionRow[];
  }

  getSummary(): DOAlbumSummary {
    const counts = this.ctx.storage.sql
      .exec<{ fav_count: number; note_count: number }>(
        `SELECT
           COALESCE(SUM(CASE WHEN is_favorite = 1 THEN 1 ELSE 0 END), 0) AS fav_count,
           COALESCE(SUM(CASE WHEN trim(retouch_note) != '' THEN 1 ELSE 0 END), 0) AS note_count
         FROM photo_actions`
      )
      .one();

    const metaRows = this.ctx.storage.sql
      .exec<{
        status: string | null;
        submitted_at: string | null;
        submitted_by: string;
        client_message: string;
      }>("SELECT status, submitted_at, submitted_by, client_message FROM album_meta WHERE id = 1")
      .toArray();
    const meta = metaRows[0];

    return {
      favoriteCount: Number(counts.fav_count ?? 0),
      noteCount: Number(counts.note_count ?? 0),
      status: meta?.status ?? null,
      submittedAt: meta?.submitted_at ?? null,
      submittedBy: meta?.submitted_by ?? "",
      clientMessage: meta?.client_message ?? "",
    };
  }

  getSubmissions(): DOSubmissionRow[] {
    return this.ctx.storage.sql
      .exec<Record<string, SqlStorageValue>>(
        "SELECT * FROM submissions ORDER BY created_at DESC LIMIT 30"
      )
      .toArray() as unknown as DOSubmissionRow[];
  }

  updateAction(input: UpdateActionInput): UpdateActionResult {
    const existingRows = this.ctx.storage.sql
      .exec<Record<string, SqlStorageValue>>(
        "SELECT * FROM photo_actions WHERE photo_key = ?",
        input.photoKey
      )
      .toArray() as unknown as DOActionRow[];
    const existing = existingRows[0] ?? null;

    const prevFav = existing?.is_favorite ?? 0;
    const prevFavAt = existing?.favorited_at ?? null;
    const prevNote = existing?.retouch_note ?? "";
    const prevNoteAt = existing?.note_updated_at ?? null;

    let nextFav = prevFav;
    let nextFavAt = prevFavAt;
    if (input.isFavorite !== undefined) {
      const wantsFav = input.isFavorite ? 1 : 0;
      if (wantsFav === 1 && prevFav === 0 && input.maxFavorites && input.maxFavorites > 0) {
        const cntRow = this.ctx.storage.sql
          .exec<{ cnt: number }>(
            "SELECT COUNT(*) AS cnt FROM photo_actions WHERE is_favorite = 1"
          )
          .one();
        if (Number(cntRow.cnt ?? 0) >= input.maxFavorites) {
          return {
            ok: false,
            status: 409,
            error: `Đã đạt giới hạn tối đa ${input.maxFavorites} ảnh trong gói chụp. Bỏ tim ảnh khác để chọn ảnh này.`,
          };
        }
      }
      nextFav = wantsFav;
      nextFavAt = wantsFav === 1 ? new Date().toISOString() : null;
    }

    let nextNote = prevNote;
    let nextNoteAt = prevNoteAt;
    if (input.retouchNote !== undefined) {
      nextNote = input.retouchNote.trim().slice(0, 600);
      nextNoteAt = nextNote ? new Date().toISOString() : null;
    }

    if (nextFav === 0 && nextNote === "") {
      if (existing) {
        this.ctx.storage.sql.exec("DELETE FROM photo_actions WHERE photo_key = ?", input.photoKey);
      }
    } else {
      this.ctx.storage.sql.exec(
        `INSERT INTO photo_actions (
          photo_key, drive_file_id, name, subfolder, mime_type, size_bytes,
          width, height, taken_at, is_favorite, favorited_at, retouch_note, note_updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(photo_key) DO UPDATE SET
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
          note_updated_at = excluded.note_updated_at`,
        input.photoKey,
        input.driveFileId,
        input.name,
        input.subfolder,
        input.mimeType,
        input.sizeBytes,
        input.width,
        input.height,
        input.takenAt,
        nextFav,
        nextFavAt,
        nextNote,
        nextNoteAt
      );
    }

    const updatedCount = this.ctx.storage.sql
      .exec<{ cnt: number }>("SELECT COUNT(*) AS cnt FROM photo_actions WHERE is_favorite = 1")
      .one();

    const action: DOActionRow = {
      photo_key: input.photoKey,
      drive_file_id: input.driveFileId,
      name: input.name,
      subfolder: input.subfolder,
      mime_type: input.mimeType,
      size_bytes: input.sizeBytes,
      width: input.width,
      height: input.height,
      taken_at: input.takenAt,
      is_favorite: nextFav,
      favorited_at: nextFavAt,
      retouch_note: nextNote,
      note_updated_at: nextNoteAt,
    };

    return {
      ok: true,
      action,
      favoriteCount: Number(updatedCount.cnt ?? 0),
    };
  }

  submitSelection(input: { clientName: string; clientMessage: string }): SubmitSelectionResult {
    const favs = this.ctx.storage.sql
      .exec<{ name: string; retouch_note: string }>(
        "SELECT name, retouch_note FROM photo_actions WHERE is_favorite = 1 ORDER BY subfolder ASC, name ASC"
      )
      .toArray();

    if (favs.length === 0) {
      return {
        ok: false,
        status: 400,
        error: "Vui lòng tim ít nhất 1 ảnh trước khi gửi danh sách.",
      };
    }

    const now = new Date().toISOString();
    const submittedBy = (input.clientName || "Khách hàng").trim().slice(0, 100);
    const clientMessage = (input.clientMessage || "").trim().slice(0, 1000);
    const id = crypto.randomUUID();

    this.ctx.storage.sql.exec(
      `INSERT INTO submissions (id, client_name, client_message, favorite_count, photo_names_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
      id,
      submittedBy,
      clientMessage,
      favs.length,
      JSON.stringify(favs.map((p) => ({ name: p.name, note: p.retouch_note }))),
      now
    );

    this.ctx.storage.sql.exec(
      `INSERT INTO album_meta (id, status, submitted_at, submitted_by, client_message)
       VALUES (1, 'submitted', ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         status = 'submitted',
         submitted_at = excluded.submitted_at,
         submitted_by = excluded.submitted_by,
         client_message = excluded.client_message`,
      now,
      submittedBy,
      clientMessage
    );

    return {
      ok: true,
      status: "submitted",
      submitted_at: now,
      submitted_by: submittedBy,
      client_message: clientMessage,
      favorite_count: favs.length,
    };
  }

  clearAll(): void {
    this.ctx.storage.sql.exec("DELETE FROM photo_actions");
    this.ctx.storage.sql.exec("DELETE FROM submissions");
    this.ctx.storage.sql.exec("DELETE FROM album_meta");
  }
}
