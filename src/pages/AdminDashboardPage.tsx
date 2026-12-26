import { useCallback, useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import {
  Camera,
  Copy,
  ExternalLink,
  FolderPlus,
  Heart,
  Image,
  Loader2,
  Lock,
  LogOut,
  MessageSquare,
  Plus,
  Settings,
  Sparkles,
  X,
  AlertTriangle,
} from "lucide-react";
import type { AdminAlbumSummary, AdminMe } from "../types";
import {
  apiJson,
  ApiError,
  copyTextToClipboard,
  formatDateVi,
  STATUS_META,
} from "../lib/api";
import { AdminLoginPage } from "./AdminLoginPage";
import { useToast } from "../components/Toast";

export function AdminDashboardPage() {
  const navigate = useNavigate();
  const { showToast } = useToast();

  const [me, setMe] = useState<AdminMe | null>(null);
  const [albums, setAlbums] = useState<AdminAlbumSummary[]>([]);
  const [loading, setLoading] = useState(true);

  // Create Album Modal
  const [createOpen, setCreateOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [creatingDemo, setCreatingDemo] = useState(false);
  const [driveUrl, setDriveUrl] = useState("");
  const [title, setTitle] = useState("");
  const [clientName, setClientName] = useState("");
  const [shootDate, setShootDate] = useState(new Date().toISOString().slice(0, 10));
  const [description, setDescription] = useState("");
  const [pinCode, setPinCode] = useState("");
  const [maxFavorites, setMaxFavorites] = useState("");
  const [allowDownload, setAllowDownload] = useState(true);
  const [includeSubfolders, setIncludeSubfolders] = useState(false);
  const [autoSync, setAutoSync] = useState(true);
  const [createError, setCreateError] = useState<string | null>(null);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const meRes = await apiJson<AdminMe>("/api/admin/me");
      setMe(meRes);
      if (meRes.authenticated) {
        const albRes = await apiJson<{ albums: AdminAlbumSummary[] }>("/api/admin/albums");
        setAlbums(albRes.albums);
      }
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : "Lỗi tải dữ liệu.", "error");
    } finally {
      setLoading(false);
    }
  }, [showToast]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  async function handleLogout() {
    await apiJson("/api/admin/logout", { method: "POST" });
    setMe((prev) => (prev ? { ...prev, authenticated: false } : null));
    setAlbums([]);
  }

  async function handleCreateDriveAlbum(e: React.FormEvent) {
    e.preventDefault();
    setCreateError(null);
    setCreating(true);
    try {
      const res = await apiJson<{ album: { id: string }; photoCount: number }>(
        "/api/admin/albums",
        {
          method: "POST",
          body: JSON.stringify({
            mode: "gdrive",
            driveUrl: driveUrl.trim(),
            title: title.trim(),
            clientName: clientName.trim(),
            shootDate,
            description: description.trim(),
            pinCode: pinCode.trim(),
            allowDownload,
            includeSubfolders,
            autoSync,
            maxFavorites: maxFavorites ? parseInt(maxFavorites, 10) || null : null,
          }),
        }
      );
      setCreateOpen(false);
      if (res.photoCount === 0) {
        showToast(
          "Đã tạo album (hiện 0 ảnh). Bạn có thể gửi link cho khách ngay — ảnh up lên Drive sẽ tự cập nhật!"
        );
      } else {
        showToast(`Đã nhập thành công ${res.photoCount} ảnh từ Google Drive!`);
      }
      navigate(`/admin/albums/${res.album.id}`);
    } catch (err) {
      setCreateError(
        err instanceof ApiError ? err.message : "Không thể import từ Google Drive."
      );
    } finally {
      setCreating(false);
    }
  }

  async function handleCreateDemoAlbum() {
    setCreatingDemo(true);
    try {
      const res = await apiJson<{ album: { id: string }; photoCount: number }>(
        "/api/admin/albums",
        {
          method: "POST",
          body: JSON.stringify({
            mode: "demo",
            allowDownload: true,
          }),
        }
      );
      showToast(`Đã tạo Album Mẫu gồm ${res.photoCount} ảnh!`);
      navigate(`/admin/albums/${res.album.id}`);
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : "Không thể tạo album mẫu.", "error");
    } finally {
      setCreatingDemo(false);
    }
  }

  async function handleCopyClientLink(slug: string, pin: string) {
    const url = `${window.location.origin}/g/${slug}`;
    const text = pin ? `${url}\nMã PIN: ${pin}` : url;
    const ok = await copyTextToClipboard(text);
    showToast(ok ? (pin ? "Đã copy link & mã PIN!" : "Đã copy link gửi khách!") : "Không thể copy.", ok ? "success" : "error");
  }

  if (loading) {
    return (
      <div className="min-h-screen bg-[#FAF9F7] flex items-center justify-center text-stone-500 gap-2">
        <Loader2 className="w-5 h-5 animate-spin" />
        <span className="text-sm">Đang tải...</span>
      </div>
    );
  }

  if (!me?.authenticated) {
    return (
      <AdminLoginPage
        studioName={me?.studioName || "LumiProof Studio"}
        onSuccess={() => void loadAll()}
      />
    );
  }

  const totalPhotos = albums.reduce((sum, a) => sum + (a.photo_count || 0), 0);
  const totalFavorites = albums.reduce((sum, a) => sum + (a.favorite_count || 0), 0);
  const submittedCount = albums.filter((a) => a.status === "submitted").length;

  return (
    <div className="min-h-screen bg-[#FAF9F7] text-zinc-900">
      {/* Top Navbar */}
      <header className="sticky top-0 z-30 bg-[#FAF9F7]/92 backdrop-blur-md border-b border-stone-200">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
          <Link to="/admin" className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-full bg-zinc-900 text-white flex items-center justify-center shrink-0">
              <Camera className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <p className="font-display text-xl font-semibold leading-none truncate">
                {me.studioName}
              </p>
              <p className="text-[11px] text-stone-500 leading-none mt-1">Bảng điều khiển Photo</p>
            </div>
          </Link>

          <div className="flex items-center gap-2">
            <Link
              to="/admin/settings"
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-medium border border-stone-200 bg-white hover:border-zinc-400 transition"
            >
              <Settings className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Cài đặt</span>
            </Link>
            <button
              type="button"
              onClick={handleLogout}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-medium text-stone-600 hover:bg-stone-200/70 transition"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Đăng xuất</span>
            </button>
          </div>
        </div>
      </header>

      <main className="max-w-6xl mx-auto px-4 sm:px-6 py-8 space-y-6">
        {/* Setup Warnings */}
        {!me.hasGoogleApiKey && (
          <div className="rounded-2xl bg-amber-50 border border-amber-200 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-start gap-3">
              <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
              <div>
                <p className="text-sm font-semibold text-amber-900">
                  Chưa cài Google Drive API Key
                </p>
                <p className="text-xs text-amber-800/80 mt-0.5">
                  Để import thư mục ảnh từ Google Drive (hỗ trợ hàng nghìn ảnh &amp; thư mục con),
                  hãy dán API Key miễn phí trong mục Cài đặt. Hoặc bấm{" "}
                  <strong>Tạo Album Mẫu</strong> để dùng thử ngay!
                </p>
              </div>
            </div>
            <Link
              to="/admin/settings"
              className="px-4 py-2 rounded-xl bg-amber-600 text-white text-xs font-medium hover:bg-amber-700 transition shrink-0 text-center"
            >
              Cài API Key ngay
            </Link>
          </div>
        )}

        {/* KPI Cards */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
          <div className="bg-white rounded-2xl border border-stone-200 p-4">
            <p className="text-xs text-stone-500">Tổng số album</p>
            <p className="text-2xl font-semibold mt-1">{albums.length}</p>
          </div>
          <div className="bg-white rounded-2xl border border-stone-200 p-4">
            <p className="text-xs text-stone-500">Khách đã gửi chọn</p>
            <p className="text-2xl font-semibold mt-1 text-rose-600">{submittedCount}</p>
          </div>
          <div className="bg-white rounded-2xl border border-stone-200 p-4">
            <p className="text-xs text-stone-500">Tổng ảnh đã tim</p>
            <p className="text-2xl font-semibold mt-1">{totalFavorites}</p>
          </div>
          <div className="bg-white rounded-2xl border border-stone-200 p-4">
            <p className="text-xs text-stone-500">Tổng số ảnh</p>
            <p className="text-2xl font-semibold mt-1">{totalPhotos}</p>
          </div>
        </div>

        {/* Section Header + Actions */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-2">
          <h2 className="font-display text-3xl font-semibold">Danh sách album</h2>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleCreateDemoAlbum}
              disabled={creatingDemo}
              className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl border border-stone-300 bg-white text-sm font-medium hover:border-zinc-900 transition disabled:opacity-50"
            >
              {creatingDemo ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Sparkles className="w-4 h-4 text-amber-600" />
              )}
              Tạo Album Mẫu (Demo)
            </button>
            <button
              type="button"
              onClick={() => {
                setCreateError(null);
                setCreateOpen(true);
              }}
              className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-zinc-900 text-white text-sm font-medium hover:bg-zinc-800 transition"
            >
              <Plus className="w-4 h-4" />
              Tạo từ link Google Drive
            </button>
          </div>
        </div>

        {/* Album Grid */}
        {albums.length === 0 ? (
          <div className="bg-white rounded-3xl border border-dashed border-stone-300 py-16 px-6 text-center">
            <div className="w-12 h-12 rounded-2xl bg-stone-100 flex items-center justify-center mx-auto mb-3 text-stone-500">
              <FolderPlus className="w-6 h-6" />
            </div>
            <h3 className="font-semibold text-base text-zinc-900">Chưa có album nào</h3>
            <p className="text-sm text-stone-500 mt-1 max-w-md mx-auto">
              Dán link thư mục Google Drive của buổi chụp để tạo ngay trang xem &amp; chọn ảnh đẹp
              cho khách hàng.
            </p>
            <div className="mt-6 flex flex-wrap justify-center gap-2">
              <button
                type="button"
                onClick={handleCreateDemoAlbum}
                disabled={creatingDemo}
                className="px-4 py-2.5 rounded-xl border border-stone-300 text-sm font-medium hover:border-zinc-900 transition"
              >
                Tạo Album Mẫu để thử
              </button>
              <button
                type="button"
                onClick={() => setCreateOpen(true)}
                className="px-4 py-2.5 rounded-xl bg-zinc-900 text-white text-sm font-medium hover:bg-zinc-800 transition"
              >
                Import từ Google Drive
              </button>
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
            {albums.map((alb) => {
              const statusInfo = STATUS_META[alb.status] || STATUS_META.open;
              const coverSrc = alb.resolved_cover_id
                ? alb.cover_source_type === "demo" && alb.cover_custom_url
                  ? alb.cover_custom_url
                  : alb.cover_drive_file_id
                  ? `https://lh3.googleusercontent.com/d/${encodeURIComponent(alb.cover_drive_file_id)}=w800`
                  : `/api/gallery/${encodeURIComponent(alb.slug)}/photos/${alb.resolved_cover_id}/image?size=thumb`
                : null;

              return (
                <div
                  key={alb.id}
                  className="bg-white rounded-2xl border border-stone-200 overflow-hidden hover:shadow-md transition flex flex-col"
                >
                  <Link
                    to={`/admin/albums/${alb.id}`}
                    className="block relative aspect-[16/10] bg-stone-100 overflow-hidden"
                  >
                    {coverSrc ? (
                      <img
                        src={coverSrc}
                        alt={alb.title}
                        referrerPolicy="no-referrer"
                        onError={(e) => {
                          if (alb.resolved_cover_id) {
                            e.currentTarget.src = `/api/gallery/${encodeURIComponent(alb.slug)}/photos/${alb.resolved_cover_id}/image?size=thumb`;
                          }
                        }}
                        className="w-full h-full object-cover hover:scale-[1.03] transition-transform duration-500"
                      />
                    ) : (
                      <div className="w-full h-full flex items-center justify-center text-stone-400">
                        <Image className="w-8 h-8" />
                      </div>
                    )}
                    <div className="absolute top-3 left-3 flex items-center gap-1.5">
                      <span
                        className={`text-[11px] font-medium px-2.5 py-0.5 rounded-full border backdrop-blur-sm ${statusInfo.className}`}
                      >
                        {statusInfo.label}
                      </span>
                      {alb.drive_folder_id === "DEMO_FOLDER" && (
                        <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-zinc-900/80 text-white">
                          DEMO
                        </span>
                      )}
                    </div>
                    {alb.pin_code && (
                      <span
                        className="absolute top-3 right-3 w-7 h-7 rounded-full bg-black/55 text-white flex items-center justify-center backdrop-blur-sm"
                        title={`Có mã PIN: ${alb.pin_code}`}
                      >
                        <Lock className="w-3.5 h-3.5" />
                      </span>
                    )}
                  </Link>

                  <div className="p-4 flex-1 flex flex-col">
                    <Link to={`/admin/albums/${alb.id}`} className="group">
                      <h3 className="font-semibold text-base text-zinc-900 group-hover:text-rose-600 transition line-clamp-1">
                        {alb.title}
                      </h3>
                    </Link>
                    <p className="text-xs text-stone-500 mt-0.5 truncate">
                      {[alb.client_name || "Chưa ghi tên khách", alb.shoot_date ? formatDateVi(alb.shoot_date) : ""]
                        .filter(Boolean)
                        .join(" • ")}
                    </p>

                    <div className="mt-3 flex items-center gap-3 text-xs text-stone-600">
                      <span className="inline-flex items-center gap-1">
                        <Image className="w-3.5 h-3.5 text-stone-400" />
                        {alb.photo_count} ảnh
                      </span>
                      <span className="inline-flex items-center gap-1 font-medium text-rose-600">
                        <Heart className="w-3.5 h-3.5 fill-rose-600" />
                        {alb.favorite_count}
                        {alb.max_favorites ? `/${alb.max_favorites}` : ""}
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <MessageSquare className="w-3.5 h-3.5 text-amber-500" />
                        {alb.note_count}
                      </span>
                    </div>

                    <div className="mt-4 pt-3 border-t border-stone-100 flex items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => handleCopyClientLink(alb.slug, alb.pin_code)}
                        className="inline-flex items-center gap-1.5 text-xs font-medium text-stone-700 hover:text-zinc-950 px-2.5 py-1.5 rounded-lg hover:bg-stone-100 transition"
                      >
                        <Copy className="w-3.5 h-3.5" />
                        Copy link khách
                      </button>
                      <div className="flex items-center gap-1">
                        <a
                          href={`/g/${alb.slug}`}
                          target="_blank"
                          rel="noreferrer"
                          className="p-1.5 rounded-lg text-stone-500 hover:text-zinc-900 hover:bg-stone-100 transition"
                          title="Mở trang khách xem"
                        >
                          <ExternalLink className="w-3.5 h-3.5" />
                        </a>
                        <Link
                          to={`/admin/albums/${alb.id}`}
                          className="text-xs font-medium px-3 py-1.5 rounded-lg bg-zinc-900 text-white hover:bg-zinc-800 transition"
                        >
                          Xem chi tiết
                        </Link>
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </main>

      {/* Create Album Modal */}
      {createOpen && (
        <div className="fixed inset-0 z-50 bg-black/55 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl w-full max-w-xl shadow-2xl max-h-[92vh] overflow-y-auto">
            <div className="px-6 py-5 border-b border-stone-200 flex items-center justify-between sticky top-0 bg-white z-10">
              <div>
                <h2 className="font-display text-2xl font-semibold">
                  Import album từ Google Drive
                </h2>
                <p className="text-xs text-stone-500 mt-0.5">
                  Chỉ cần dán link thư mục đã bật chia sẻ công khai
                </p>
              </div>
              <button
                type="button"
                onClick={() => setCreateOpen(false)}
                className="p-2 rounded-full hover:bg-stone-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleCreateDriveAlbum} className="p-6 space-y-4">
              <div className="rounded-xl bg-stone-50 border border-stone-200 p-3 text-xs text-stone-600 leading-relaxed">
                <strong>Lưu ý trên Google Drive:</strong> Chuột phải vào thư mục ảnh →{" "}
                <em>Chia sẻ</em> → Quyền truy cập chung chọn{" "}
                <strong>&ldquo;Bất kỳ ai có đường liên kết&rdquo; (Người xem)</strong> → Sao chép đường
                liên kết và dán vào ô bên dưới. Có thể tạo và gửi link cho khách ngay cả khi thư mục
                chưa có ảnh — ảnh tải lên sau sẽ tự động đồng bộ!
              </div>

              <div>
                <label className="block text-xs font-medium text-stone-700 mb-1.5">
                  Link thư mục Google Drive <span className="text-rose-600">*</span>
                </label>
                <input
                  type="text"
                  required
                  value={driveUrl}
                  onChange={(e) => setDriveUrl(e.target.value)}
                  placeholder="https://drive.google.com/drive/folders/1AbCdEf..."
                  className="w-full px-3.5 py-2.5 rounded-xl border border-stone-300 focus:border-zinc-900 focus:outline-none text-sm"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-stone-700 mb-1.5">
                    Tên album (tự lấy tên folder nếu để trống)
                  </label>
                  <input
                    type="text"
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder="VD: Cưới Hoàng & Lan"
                    className="w-full px-3.5 py-2.5 rounded-xl border border-stone-300 focus:border-zinc-900 focus:outline-none text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-stone-700 mb-1.5">
                    Tên khách hàng
                  </label>
                  <input
                    type="text"
                    value={clientName}
                    onChange={(e) => setClientName(e.target.value)}
                    placeholder="VD: Hoàng & Lan"
                    className="w-full px-3.5 py-2.5 rounded-xl border border-stone-300 focus:border-zinc-900 focus:outline-none text-sm"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-stone-700 mb-1.5">
                    Ngày chụp
                  </label>
                  <input
                    type="date"
                    value={shootDate}
                    onChange={(e) => setShootDate(e.target.value)}
                    className="w-full px-3 py-2.5 rounded-xl border border-stone-300 focus:border-zinc-900 focus:outline-none text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-stone-700 mb-1.5">
                    Mã PIN (tùy chọn)
                  </label>
                  <input
                    type="text"
                    value={pinCode}
                    onChange={(e) => setPinCode(e.target.value)}
                    placeholder="Để trống = công khai"
                    className="w-full px-3 py-2.5 rounded-xl border border-stone-300 focus:border-zinc-900 focus:outline-none text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-stone-700 mb-1.5">
                    Giới hạn ảnh tim
                  </label>
                  <input
                    type="number"
                    min={1}
                    value={maxFavorites}
                    onChange={(e) => setMaxFavorites(e.target.value)}
                    placeholder="Không giới hạn"
                    className="w-full px-3 py-2.5 rounded-xl border border-stone-300 focus:border-zinc-900 focus:outline-none text-sm"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-stone-700 mb-1.5">
                  Lời giới thiệu ngắn / hướng dẫn cho khách
                </label>
                <textarea
                  rows={2}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="VD: Các bạn chọn giúp mình 30 tấm ưng nhất và ghi chú yêu cầu chỉnh sửa nhé!"
                  className="w-full px-3.5 py-2.5 rounded-xl border border-stone-300 focus:border-zinc-900 focus:outline-none text-sm resize-none"
                />
              </div>

              <div className="space-y-2 pt-1">
                <label className="flex items-center gap-2.5 text-sm cursor-pointer">
                  <input
                    type="checkbox"
                    checked={allowDownload}
                    onChange={(e) => setAllowDownload(e.target.checked)}
                    className="w-4 h-4 rounded accent-zinc-900"
                  />
                  <span>Cho phép khách tải ảnh gốc &amp; tải ZIP</span>
                </label>
                <label className="flex items-center gap-2.5 text-sm cursor-pointer">
                  <input
                    type="checkbox"
                    checked={includeSubfolders}
                    onChange={(e) => setIncludeSubfolders(e.target.checked)}
                    className="w-4 h-4 rounded accent-zinc-900"
                  />
                  <span>Quét cả ảnh trong thư mục con (tạo tab lọc theo tên folder con)</span>
                </label>
                <label className="flex items-center gap-2.5 text-sm cursor-pointer">
                  <input
                    type="checkbox"
                    checked={autoSync}
                    onChange={(e) => setAutoSync(e.target.checked)}
                    className="w-4 h-4 rounded accent-zinc-900"
                  />
                  <span>
                    <strong>Tự động cập nhật</strong> khi thêm/xóa ảnh trên Google Drive (khách thấy
                    ngay)
                  </span>
                </label>
              </div>

              {createError && (
                <div className="rounded-xl bg-rose-50 border border-rose-200 px-3.5 py-2.5 text-xs text-rose-700">
                  {createError}
                </div>
              )}

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setCreateOpen(false)}
                  className="px-4 py-2.5 rounded-xl text-sm text-stone-600 hover:bg-stone-100 transition"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  disabled={creating}
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-zinc-900 text-white text-sm font-medium hover:bg-zinc-800 transition disabled:opacity-50"
                >
                  {creating ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      Đang quét ảnh...
                    </>
                  ) : (
                    <>
                      <FolderPlus className="w-4 h-4" />
                      Import ngay
                    </>
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
