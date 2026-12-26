import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import {
  ArrowLeft,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  KeyRound,
  Loader2,
  Save,
  Shield,
  Trash2,
} from "lucide-react";
import type { AdminMe, AdminSettings } from "../types";
import { apiJson, ApiError } from "../lib/api";
import { AdminLoginPage } from "./AdminLoginPage";
import { useToast } from "../components/Toast";

export function AdminSettingsPage() {
  const { showToast } = useToast();

  const [me, setMe] = useState<AdminMe | null>(null);
  const [settings, setSettings] = useState<AdminSettings | null>(null);
  const [loading, setLoading] = useState(true);

  const [studioName, setStudioName] = useState("");
  const [studioTagline, setStudioTagline] = useState("");
  const [googleApiKey, setGoogleApiKey] = useState("");
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [saving, setSaving] = useState(false);
  const [showGuide, setShowGuide] = useState(true);

  const loadSettings = useCallback(async () => {
    setLoading(true);
    try {
      const meRes = await apiJson<AdminMe>("/api/admin/me");
      setMe(meRes);
      if (!meRes.authenticated) {
        setLoading(false);
        return;
      }
      const res = await apiJson<AdminSettings>("/api/admin/settings");
      setSettings(res);
      setStudioName(res.studioName);
      setStudioTagline(res.studioTagline);
      if (res.hasGoogleApiKey) {
        setShowGuide(false);
      }
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : "Không thể tải cài đặt.", "error");
    } finally {
      setLoading(false);
    }
  }, [showToast]);

  useEffect(() => {
    void loadSettings();
  }, [loadSettings]);

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      const res = await apiJson<AdminSettings>("/api/admin/settings", {
        method: "PUT",
        body: JSON.stringify({
          studioName: studioName.trim(),
          studioTagline: studioTagline.trim(),
          googleApiKey: googleApiKey.trim() || undefined,
          currentPassword: currentPassword || undefined,
          newPassword: newPassword.trim() || undefined,
        }),
      });
      setSettings(res);
      setGoogleApiKey("");
      setCurrentPassword("");
      setNewPassword("");
      showToast("Đã lưu cài đặt thành công!");
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : "Không thể lưu cài đặt.", "error");
    } finally {
      setSaving(false);
    }
  }

  async function handleClearApiKey() {
    if (!window.confirm("Xóa Google API Key đang lưu trong database?")) return;
    try {
      const res = await apiJson<AdminSettings>("/api/admin/settings", {
        method: "PUT",
        body: JSON.stringify({ clearGoogleApiKey: true }),
      });
      setSettings(res);
      showToast("Đã gỡ Google API Key khỏi database.");
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : "Không thể xóa key.", "error");
    }
  }

  if (loading) {
    return (
      <div className="min-h-screen bg-[#FAF9F7] flex items-center justify-center text-stone-500 gap-2">
        <Loader2 className="w-5 h-5 animate-spin" />
        <span className="text-sm">Đang tải cài đặt...</span>
      </div>
    );
  }

  if (!me?.authenticated) {
    return (
      <AdminLoginPage
        studioName={me?.studioName || "LumiProof Studio"}
        onSuccess={() => void loadSettings()}
      />
    );
  }

  return (
    <div className="min-h-screen bg-[#FAF9F7] text-zinc-900 pb-16">
      <header className="sticky top-0 z-30 bg-[#FAF9F7]/92 backdrop-blur-md border-b border-stone-200">
        <div className="max-w-4xl mx-auto px-4 sm:px-6 h-16 flex items-center gap-3">
          <Link
            to="/admin"
            className="p-2 rounded-xl hover:bg-stone-200/70 transition"
            title="Quay lại Dashboard"
          >
            <ArrowLeft className="w-4 h-4" />
          </Link>
          <div>
            <h1 className="font-display text-2xl font-semibold leading-none">Cài đặt Studio</h1>
            <p className="text-[11px] text-stone-500 mt-1">
              Tên thương hiệu, Google Drive API Key &amp; mật khẩu quản trị
            </p>
          </div>
        </div>
      </header>

      <main className="max-w-4xl mx-auto px-4 sm:px-6 pt-6 space-y-6">
        <form onSubmit={handleSave} className="space-y-6">
          {/* Brand Info */}
          <section className="bg-white rounded-2xl border border-stone-200 p-6 space-y-4">
            <h2 className="text-base font-semibold">Thương hiệu hiển thị</h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-stone-700 mb-1.5">
                  Tên Studio / Nhiếp ảnh gia
                </label>
                <input
                  type="text"
                  value={studioName}
                  onChange={(e) => setStudioName(e.target.value)}
                  placeholder="LumiProof Studio"
                  className="w-full px-3.5 py-2.5 rounded-xl border border-stone-300 focus:border-zinc-900 focus:outline-none text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-stone-700 mb-1.5">
                  Khẩu hiệu / dòng mô tả footer
                </label>
                <input
                  type="text"
                  value={studioTagline}
                  onChange={(e) => setStudioTagline(e.target.value)}
                  placeholder="Không gian xem & chọn ảnh riêng tư..."
                  className="w-full px-3.5 py-2.5 rounded-xl border border-stone-300 focus:border-zinc-900 focus:outline-none text-sm"
                />
              </div>
            </div>
          </section>

          {/* Google Drive API Key */}
          <section className="bg-white rounded-2xl border border-stone-200 p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <KeyRound className="w-4 h-4 text-amber-600" />
                <h2 className="text-base font-semibold">Google Drive API Key</h2>
              </div>
              {settings?.hasGoogleApiKey ? (
                <span className="inline-flex items-center gap-1.5 text-xs font-medium px-2.5 py-1 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  Đã kết nối ({settings.googleApiKeySource === "secret" ? "Wrangler Secret" : "Database"})
                </span>
              ) : (
                <span className="text-xs font-medium px-2.5 py-1 rounded-full bg-amber-50 text-amber-800 border border-amber-200">
                  Chưa cài đặt
                </span>
              )}
            </div>

            {settings?.hasGoogleApiKey && (
              <div className="flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl bg-stone-50 border border-stone-200 text-xs">
                <span className="font-mono text-stone-700">{settings.googleApiKeyMasked}</span>
                {settings.googleApiKeySource === "db" && (
                  <button
                    type="button"
                    onClick={handleClearApiKey}
                    className="inline-flex items-center gap-1 text-rose-600 hover:underline"
                  >
                    <Trash2 className="w-3.5 h-3.5" /> Gỡ key
                  </button>
                )}
              </div>
            )}

            <div>
              <label className="block text-xs font-medium text-stone-700 mb-1.5">
                {settings?.hasGoogleApiKey
                  ? "Dán API Key mới nếu muốn thay thế"
                  : "Dán Google Drive API Key (AIza...)"}
              </label>
              <input
                type="password"
                value={googleApiKey}
                onChange={(e) => setGoogleApiKey(e.target.value)}
                placeholder="AIzaSy..."
                className="w-full px-3.5 py-2.5 rounded-xl border border-stone-300 focus:border-zinc-900 focus:outline-none text-sm font-mono"
              />
            </div>

            {/* Step-by-step guide */}
            <div className="rounded-xl border border-stone-200 bg-stone-50 overflow-hidden">
              <button
                type="button"
                onClick={() => setShowGuide((v) => !v)}
                className="w-full px-4 py-3 flex items-center justify-between text-xs font-semibold text-stone-800 hover:bg-stone-100 transition"
              >
                <span>Hướng dẫn lấy Google Drive API Key miễn phí (chỉ mất 2 phút)</span>
                {showGuide ? (
                  <ChevronUp className="w-4 h-4" />
                ) : (
                  <ChevronDown className="w-4 h-4" />
                )}
              </button>
              {showGuide && (
                <ol className="px-5 pb-4 pt-1 space-y-2 text-xs text-stone-600 list-decimal list-inside leading-relaxed">
                  <li>
                    Truy cập{" "}
                    <a
                      href="https://console.cloud.google.com/"
                      target="_blank"
                      rel="noreferrer"
                      className="text-sky-700 underline"
                    >
                      Google Cloud Console
                    </a>{" "}
                    và đăng nhập bằng tài khoản Gmail bất kỳ (miễn phí, không cần gắn thẻ).
                  </li>
                  <li>
                    Bấm chọn Project ở góc trên → <strong>New Project</strong> → đặt tên ví dụ{" "}
                    <code>LumiProof</code> → <strong>Create</strong>.
                  </li>
                  <li>
                    Vào menu <strong>APIs &amp; Services → Library</strong> → tìm{" "}
                    <strong>Google Drive API</strong> → bấm <strong>Enable</strong>.
                  </li>
                  <li>
                    Vào <strong>APIs &amp; Services → Credentials</strong> →{" "}
                    <strong>Create Credentials → API key</strong>.
                  </li>
                  <li>
                    Copy đoạn mã bắt đầu bằng <code>AIza...</code> dán vào ô phía trên và nhấn{" "}
                    <strong>Lưu thay đổi</strong>.
                  </li>
                  <li>
                    <em>Khuyến nghị bảo mật:</em> bấm <strong>Edit API key → API restrictions</strong>{" "}
                    và giới hạn chỉ cho phép <strong>Google Drive API</strong>.
                  </li>
                </ol>
              )}
            </div>
          </section>

          {/* Admin Password */}
          <section className="bg-white rounded-2xl border border-stone-200 p-6 space-y-4">
            <div className="flex items-center gap-2">
              <Shield className="w-4 h-4 text-zinc-700" />
              <h2 className="text-base font-semibold">Đổi mật khẩu quản trị</h2>
            </div>
            {settings?.isDefaultPassword && (
              <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-xl px-3.5 py-2.5">
                Bạn đang dùng mật khẩu mặc định (<code>admin123</code>). Hãy đổi mật khẩu mạnh hơn
                trước khi đưa web lên mạng gửi khách!
              </p>
            )}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-stone-700 mb-1.5">
                  Mật khẩu hiện tại
                </label>
                <input
                  type="password"
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  placeholder="Để trống nếu không đổi"
                  className="w-full px-3.5 py-2.5 rounded-xl border border-stone-300 focus:border-zinc-900 focus:outline-none text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-stone-700 mb-1.5">
                  Mật khẩu mới (ít nhất 6 ký tự)
                </label>
                <input
                  type="password"
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  placeholder="Nhập mật khẩu mới..."
                  className="w-full px-3.5 py-2.5 rounded-xl border border-stone-300 focus:border-zinc-900 focus:outline-none text-sm"
                />
              </div>
            </div>
          </section>

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-2 px-6 py-3 rounded-xl bg-zinc-900 text-white text-sm font-medium hover:bg-zinc-800 transition disabled:opacity-50"
            >
              <Save className="w-4 h-4" />
              {saving ? "Đang lưu..." : "Lưu thay đổi"}
            </button>
          </div>
        </form>
      </main>
    </div>
  );
}
