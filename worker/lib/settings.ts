import { verifyStoredPassword } from "./crypto";

export async function getSettingsMap(db: D1Database): Promise<Record<string, string>> {
  const { results } = await db.prepare("SELECT key, value FROM settings").all<{
    key: string;
    value: string;
  }>();
  const map: Record<string, string> = {};
  for (const row of results) {
    map[row.key] = row.value;
  }
  return map;
}

export async function upsertSetting(db: D1Database, key: string, value: string): Promise<void> {
  await db
    .prepare(
      `INSERT INTO settings (key, value, updated_at)
       VALUES (?, ?, datetime('now'))
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')`
    )
    .bind(key, value)
    .run();
}

export async function deleteSetting(db: D1Database, key: string): Promise<void> {
  await db.prepare("DELETE FROM settings WHERE key = ?").bind(key).run();
}

export async function resolveGoogleApiKey(
  env: Env,
  db: D1Database
): Promise<{ key: string | null; source: "secret" | "db" | "none" }> {
  const row = await db
    .prepare("SELECT value FROM settings WHERE key = 'google_api_key'")
    .first<{ value: string }>();
  if (row && row.value.trim()) {
    return { key: row.value.trim(), source: "db" };
  }
  if (env.GOOGLE_API_KEY && env.GOOGLE_API_KEY.trim()) {
    return { key: env.GOOGLE_API_KEY.trim(), source: "secret" };
  }
  return { key: null, source: "none" };
}

export function maskSecret(value: string | null): string {
  if (!value) return "";
  if (value.length <= 10) return "••••••";
  return `${value.slice(0, 6)}••••${value.slice(-4)}`;
}

export async function getStudioInfo(
  db: D1Database
): Promise<{ studioName: string; studioTagline: string }> {
  const settings = await getSettingsMap(db);
  return {
    studioName: settings.studio_name?.trim() || "LumiProof Studio",
    studioTagline:
      settings.studio_tagline?.trim() || "Không gian xem & chọn ảnh riêng tư cho khách hàng",
  };
}

export async function isUsingDefaultPassword(env: Env, db: D1Database): Promise<boolean> {
  const row = await db
    .prepare("SELECT value FROM settings WHERE key = 'admin_password_hash'")
    .first<{ value: string }>();
  if (row?.value) return false;
  return !env.ADMIN_PASSWORD || env.ADMIN_PASSWORD === "admin123";
}

export async function verifyAdminPassword(
  password: string,
  env: Env,
  db: D1Database
): Promise<boolean> {
  const row = await db
    .prepare("SELECT value FROM settings WHERE key = 'admin_password_hash'")
    .first<{ value: string }>();
  if (row?.value) {
    return verifyStoredPassword(password, row.value);
  }
  const expected = env.ADMIN_PASSWORD?.trim() || "admin123";
  return verifyStoredPassword(password, expected);
}

export function getSessionSecret(env: Env): string {
  return (
    env.SESSION_SECRET?.trim() ||
    env.ADMIN_PASSWORD?.trim() ||
    "local-dev-session-secret-change-in-prod"
  );
}
