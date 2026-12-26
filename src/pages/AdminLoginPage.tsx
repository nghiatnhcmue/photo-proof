import { useState } from "react";
import { Link } from "react-router-dom";
import { Camera, Lock, ArrowLeft } from "lucide-react";
import { apiJson, ApiError } from "../lib/api";

interface AdminLoginPageProps {
  studioName: string;
  onSuccess: () => void;
}

export function AdminLoginPage({ studioName, onSuccess }: AdminLoginPageProps) {
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!password) return;
    setLoading(true);
    setError(null);
    try {
      await apiJson("/api/admin/login", {
        method: "POST",
        body: JSON.stringify({ password }),
      });
      onSuccess();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Đăng nhập thất bại.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen bg-[#FAF9F7] flex flex-col items-center justify-center p-6">
      <div className="w-full max-w-md bg-white border border-stone-200 rounded-3xl p-8 shadow-sm">
        <div className="flex items-center justify-center gap-2.5 mb-6">
          <div className="w-10 h-10 rounded-full bg-zinc-900 text-white flex items-center justify-center">
            <Camera className="w-5 h-5" />
          </div>
          <span className="font-display text-2xl font-semibold">{studioName}</span>
        </div>

        <h1 className="text-lg font-semibold text-center text-zinc-900">
          Đăng nhập Nhiếp Ảnh Gia
        </h1>
        <p className="text-xs text-stone-500 text-center mt-1.5">
          Quản lý album Google Drive, xem ảnh khách đã tim và ghi chú chỉnh sửa.
        </p>

        <form onSubmit={handleSubmit} className="mt-6 space-y-4">
          <div>
            <label className="block text-xs font-medium text-stone-700 mb-1.5">
              Mật khẩu quản trị
            </label>
            <div className="relative">
              <Lock className="w-4 h-4 text-stone-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Nhập mật khẩu..."
                autoFocus
                className="w-full pl-10 pr-4 py-2.5 rounded-xl border border-stone-300 focus:border-zinc-900 focus:outline-none text-sm"
              />
            </div>
          </div>

          {error && <p className="text-xs text-rose-600">{error}</p>}

          <button
            type="submit"
            disabled={loading || !password}
            className="w-full py-2.5 rounded-xl bg-zinc-900 text-white text-sm font-medium hover:bg-zinc-800 transition disabled:opacity-50"
          >
            {loading ? "Đang đăng nhập..." : "Đăng nhập"}
          </button>
        </form>

        <p className="mt-5 text-[11px] text-center text-stone-400">
          Mặc định khi chạy local: <code className="px-1.5 py-0.5 rounded bg-stone-100 text-stone-600">admin123</code> (nên đổi trong Cài đặt hoặc Wrangler Secret)
        </p>

        <div className="mt-6 text-center">
          <Link
            to="/"
            className="inline-flex items-center gap-1.5 text-xs text-stone-500 hover:text-zinc-900 transition"
          >
            <ArrowLeft className="w-3.5 h-3.5" /> Về trang chủ
          </Link>
        </div>
      </div>
    </div>
  );
}
