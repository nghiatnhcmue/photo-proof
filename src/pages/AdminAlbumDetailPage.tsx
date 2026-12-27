import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import {
  ArrowLeft,
  Check,
  Copy,
  Download,
  ExternalLink,
  Heart,
  Image,
  Loader2,
  Lock,
  MessageSquare,
  RefreshCw,
  Search,
  Settings,
  Star,
  Trash2,
  Unlock,
  Clock,
  FileSpreadsheet,
  FileText,
} from "lucide-react";
import type {
  AdminAlbum,
  AdminMe,
  AlbumStatus,
  PhotoItem,
  SubmissionRecord,
} from "../types";
import {
  apiJson,
  ApiError,
  copyTextToClipboard,
  formatDateTimeVi,
  formatDateVi,
  STATUS_META,
} from "../lib/api";
import { AdminLoginPage } from "./AdminLoginPage";
import { PhotoImage } from "../components/PhotoImage";
import { useToast } from "../components/Toast";

type TabKey = "favorites" | "all" | "settings" | "history";

export function AdminAlbumDetailPage() {
  const { id = "" } = useParams();
  const navigate = useNavigate();
  const { showToast } = useToast();

  const [me, setMe] = useState<AdminMe | null>(null);
  const [album, setAlbum] = useState<AdminAlbum | null>(null);
  const [photos, setPhotos] = useState<PhotoItem[]>([]);
  const [submissions, setSubmissions] = useState<SubmissionRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [activeTab, setActiveTab] = useState<TabKey>("favorites");
  const [searchQuery, setSearchQuery] = useState("");
  const [syncing, setSyncing] = useState(false);
  const [savingSettings, setSavingSettings] = useState(false);

  // Settings form state
  const [formTitle, setFormTitle] = useState("");
  const [formClientName, setFormClientName] = useState("");
  const [formShootDate, setFormShootDate] = useState("");
  const [formDescription, setFormDescription] = useState("");
  const [formPinCode, setFormPinCode] = useState("");
  const [formMaxFav, setFormMaxFav] = useState("");
  const [formAllowDownload, setFormAllowDownload] = useState(true);
  const [formIsLocked, setFormIsLocked] = useState(false);
  const [formStatus, setFormStatus] = useState<AlbumStatus>("open");
  const [formIncludeSubfolders, setFormIncludeSubfolders] = useState(false);
  const [formAutoSync, setFormAutoSync] = useState(true);
  const [formDriveUrl, setFormDriveUrl] = useState("");

  const applyAlbumToForm = useCallback((alb: AdminAlbum) => {
    setFormTitle(alb.title);
    setFormClientName(alb.client_name);
    setFormShootDate(alb.shoot_date);
    setFormDescription(alb.description);
    setFormPinCode(alb.pin_code);
    setFormMaxFav(alb.max_favorites ? String(alb.max_favorites) : "");
    setFormAllowDownload(Boolean(alb.allow_download));
    setFormIsLocked(Boolean(alb.is_locked));
    setFormStatus(alb.status);
    setFormIncludeSubfolders(Boolean(alb.include_subfolders));
    setFormAutoSync(Boolean(alb.auto_sync));
    setFormDriveUrl(alb.drive_folder_url || "");
  }, []);

  const loadDetail = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const meRes = await apiJson<AdminMe>("/api/admin/me");
      setMe(meRes);
      if (!meRes.authenticated) {
        setLoading(false);
        return;
      }
      const res = await apiJson<{
        album: AdminAlbum;
        photos: PhotoItem[];
        submissions: SubmissionRecord[];
      }>(`/api/admin/albums/${encodeURIComponent(id)}`);
      setAlbum(res.album);
      setPhotos(res.photos);
      setSubmissions(res.submissions);
      applyAlbumToForm(res.album);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Không thể tải chi tiết album.");
    } finally {
      setLoading(false);
    }
  }, [id, applyAlbumToForm]);

  useEffect(() => {
    void loadDetail();
  }, [loadDetail]);

  const favoritePhotos = useMemo(() => photos.filter((p) => p.is_favorite === 1), [photos]);
  const notedPhotos = useMemo(
    () => photos.filter((p) => p.retouch_note.trim().length > 0),
    [photos]
  );

  const visibleAllPhotos = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return photos;
    return photos.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        p.subfolder.toLowerCase().includes(q) ||
        p.retouch_note.toLowerCase().includes(q)
    );
  }, [photos, searchQuery]);

  async function handleCopyLightroom(kind: "withExt" | "withoutExt" | "windowsSearch") {
    if (!album) return;
    try {
      const res = await apiJson<{
        count: number;
        withExt: string;
        withoutExt: string;
        windowsSearch: string;
      }>(`/api/admin/albums/${album.id}/export?format=lightroom&scope=favorites`);
      if (res.count === 0) {
        showToast("Chưa có ảnh nào được khách thả tim.", "info");
        return;
      }
      const text = res[kind];
      const ok = await copyTextToClipboard(text);
      const label =
        kind === "withExt"
          ? "tên file có đuôi"
          : kind === "withoutExt"
          ? "tên file không đuôi (RAW)"
          : "cú pháp lọc Windows Explorer";
      showToast(ok ? `Đã copy ${label} (${res.count} ảnh)!` : "Không thể copy.", ok ? "success" : "error");
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : "Lỗi xuất danh sách.", "error");
    }
  }

  async function handleCopyShareLink(includePin: boolean) {
    if (!album) return;
    const url = `${window.location.origin}/g/${album.slug}`;
    const text =
      includePin && album.pin_code ? `${url}\nMã PIN xem ảnh: ${album.pin_code}` : url;
    const ok = await copyTextToClipboard(text);
    showToast(ok ? "Đã copy link gửi khách!" : "Không thể copy.", ok ? "success" : "error");
  }

  async function handleSyncDrive() {
    if (!album || syncing) return;
    setSyncing(true);
    try {
      const res = await apiJson<{
        added: number;
        updated: number;
        removed: number;
        total: number;
      }>(`/api/admin/albums/${album.id}/sync`, { method: "POST" });
      showToast(
        `Đồng bộ xong! +${res.added} mới, -${res.removed} đã xóa (Tổng ${res.total} ảnh).`
      );
      await loadDetail();
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : "Đồng bộ thất bại.", "error");
    } finally {
      setSyncing(false);
    }
  }

  async function handleToggleLockQuick() {
    if (!album) return;
    const nextLocked = !album.is_locked;
    try {
      const res = await apiJson<{ album: AdminAlbum }>(`/api/admin/albums/${album.id}`, {
        method: "PATCH",
        body: JSON.stringify({ is_locked: nextLocked }),
      });
      setAlbum(res.album);
      setFormIsLocked(Boolean(res.album.is_locked));
      showToast(
        nextLocked
          ? "Đã khóa chọn ảnh — khách không thể thay đổi tim/ghi chú."
          : "Đã mở khóa — khách có thể tiếp tục chọn ảnh."
      );
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : "Không thể cập nhật.", "error");
    }
  }

  async function handleSetCover(photoId: string) {
    if (!album) return;
    try {
      const res = await apiJson<{ album: AdminAlbum }>(`/api/admin/albums/${album.id}`, {
        method: "PATCH",
        body: JSON.stringify({ cover_photo_id: photoId }),
      });
      setAlbum(res.album);
      showToast("Đã đặt làm ảnh bìa album.");
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : "Không thể đổi ảnh bìa.", "error");
    }
  }

  async function handleSaveSettings(e: React.FormEvent) {
    e.preventDefault();
    if (!album || savingSettings) return;
    setSavingSettings(true);
    try {
      const res = await apiJson<{ album: AdminAlbum }>(`/api/admin/albums/${album.id}`, {
        method: "PATCH",
        body: JSON.stringify({
          title: formTitle.trim(),
          client_name: formClientName.trim(),
          shoot_date: formShootDate,
          description: formDescription.trim(),
          pin_code: formPinCode.trim(),
          max_favorites: formMaxFav ? parseInt(formMaxFav, 10) || null : null,
          allow_download: formAllowDownload,
          is_locked: formIsLocked,
          status: formStatus,
          include_subfolders: formIncludeSubfolders,
          auto_sync: formAutoSync,
          drive_folder_url: album.drive_folder_id !== "DEMO_FOLDER" ? formDriveUrl.trim() : undefined,
        }),
      });
      setAlbum(res.album);
      applyAlbumToForm(res.album);
      showToast("Đã lưu cài đặt album.");
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : "Không thể lưu cài đặt.", "error");
    } finally {
      setSavingSettings(false);
    }
  }

  async function handleDeleteAlbum() {
    if (!album) return;
    const confirmed = window.confirm(
      `Bạn chắc chắn muốn xóa album "${album.title}"? Toàn bộ lịch sử tim và ghi chú sẽ bị xóa vĩnh viễn (ảnh trên Google Drive không bị ảnh hưởng).`
    );
    if (!confirmed) return;
    try {
      await apiJson(`/api/admin/albums/${album.id}`, { method: "DELETE" });
      showToast("Đã xóa album.");
      navigate("/admin");
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : "Không thể xóa album.", "error");
    }
  }

  if (loading) {
    return (
      <div className="min-h-screen bg-[#FAF9F7] flex items-center justify-center text-stone-500 gap-2">
        <Loader2 className="w-5 h-5 animate-spin" />
        <span className="text-sm">Đang tải album...</span>
      </div>
    );
  }

  if (!me?.authenticated) {
    return (
      <AdminLoginPage
        studioName={me?.studioName || "LumiProof Studio"}
        onSuccess={() => void loadDetail()}
      />
    );
  }

  if (error || !album) {
    return (
      <div className="min-h-screen bg-[#FAF9F7] flex flex-col items-center justify-center p-6 text-center">
        <p className="text-sm text-rose-600">{error || "Không tìm thấy album."}</p>
        <Link
          to="/admin"
          className="mt-4 px-4 py-2 rounded-xl bg-zinc-900 text-white text-sm"
        >
          Quay lại Dashboard
        </Link>
      </div>
    );
  }

  const statusMeta = STATUS_META[album.status] || STATUS_META.open;
  const shareUrl = `${window.location.origin}/g/${album.slug}`;
  const isDemo = album.drive_folder_id === "DEMO_FOLDER";

  return (
    <div className="min-h-screen bg-[#FAF9F7] text-zinc-900 pb-16">
      {/* Header */}
      <header className="sticky top-0 z-30 bg-[#FAF9F7]/92 backdrop-blur-md border-b border-stone-200">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <Link
              to="/admin"
              className="p-2 rounded-xl hover:bg-stone-200/70 transition shrink-0"
              title="Quay lại danh sách album"
            >
              <ArrowLeft className="w-4 h-4" />
            </Link>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h1 className="font-display text-xl sm:text-2xl font-semibold truncate">
                  {album.title}
                </h1>
                <span
                  className={`hidden sm:inline-block text-[11px] font-medium px-2.5 py-0.5 rounded-full border shrink-0 ${statusMeta.className}`}
                >
                  {statusMeta.label}
                </span>
              </div>
              <p className="text-[11px] text-stone-500 truncate">
                {[album.client_name || "Chưa ghi tên khách", album.shoot_date ? formatDateVi(album.shoot_date) : ""]
                  .filter(Boolean)
                  .join(" • ")}
                {album.last_synced_at
                  ? ` • Đồng bộ gần nhất: ${formatDateTimeVi(album.last_synced_at)}`
                  : ""}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {!isDemo && (
              <button
                type="button"
                onClick={handleSyncDrive}
                disabled={syncing}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-stone-300 bg-white text-xs font-medium hover:border-zinc-900 transition disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${syncing ? "animate-spin" : ""}`} />
                <span className="hidden sm:inline">Đồng bộ Drive</span>
              </button>
            )}
            <a
              href={`/g/${album.slug}`}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-zinc-900 text-white text-xs font-medium hover:bg-zinc-800 transition"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Mở trang khách</span>
            </a>
          </div>
        </div>
      </header>

      <main className="max-w-6xl mx-auto px-4 sm:px-6 pt-6 space-y-5">
        {/* Share Link & Quick Controls Card */}
        <div className="bg-white rounded-2xl border border-stone-200 p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="min-w-0 flex-1">
            <p className="text-xs font-medium text-stone-500 mb-1.5">Link gửi cho khách hàng</p>
            <div className="flex flex-wrap items-center gap-2">
              <code className="text-xs sm:text-sm px-3 py-1.5 rounded-lg bg-stone-100 text-zinc-800 truncate max-w-full">
                {shareUrl}
              </code>
              {album.pin_code && (
                <span className="inline-flex items-center gap-1 text-xs font-medium px-2.5 py-1.5 rounded-lg bg-amber-50 text-amber-800 border border-amber-200">
                  <Lock className="w-3 h-3" /> PIN: {album.pin_code}
                </span>
              )}
              {!isDemo && Boolean(album.auto_sync) && (
                <span className="inline-flex items-center gap-1 text-xs font-medium px-2.5 py-1.5 rounded-lg bg-emerald-50 text-emerald-700 border border-emerald-200">
                  <RefreshCw className="w-3 h-3" /> Auto-sync bật
                </span>
              )}
              <button
                type="button"
                onClick={() => handleCopyShareLink(false)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-stone-100 hover:bg-stone-200 text-xs font-medium transition"
              >
                <Copy className="w-3.5 h-3.5" /> Copy link
              </button>
              {album.pin_code && (
                <button
                  type="button"
                  onClick={() => handleCopyShareLink(true)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-100 hover:bg-amber-200 text-amber-900 text-xs font-medium transition"
                >
                  <Copy className="w-3.5 h-3.5" /> Copy link + PIN
                </button>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleToggleLockQuick}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-medium border transition ${
                album.is_locked
                  ? "bg-amber-50 border-amber-300 text-amber-900 hover:bg-amber-100"
                  : "bg-white border-stone-300 text-stone-700 hover:border-zinc-900"
              }`}
            >
              {album.is_locked ? (
                <>
                  <Unlock className="w-3.5 h-3.5" /> Mở khóa chọn ảnh
                </>
              ) : (
                <>
                  <Lock className="w-3.5 h-3.5" /> Khóa chọn ảnh
                </>
              )}
            </button>
          </div>
        </div>

        {/* Client Submission Highlight Card */}
        {album.submitted_at && (
          <div className="rounded-2xl bg-rose-50/80 border border-rose-200 p-4 sm:p-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-rose-700 font-semibold text-sm">
                <Check className="w-4 h-4" />
                Khách ({album.submitted_by || album.client_name || "Khách hàng"}) đã gửi danh sách
                chọn
              </div>
              <span className="text-xs text-rose-600/80">
                {formatDateTimeVi(album.submitted_at)}
              </span>
            </div>
            {album.client_message && (
              <p className="mt-2 text-sm text-zinc-800 bg-white/80 rounded-xl px-3.5 py-2.5 border border-rose-100">
                &ldquo;{album.client_message}&rdquo;
              </p>
            )}
          </div>
        )}

        {/* Tabs */}
        <div className="border-b border-stone-200 flex items-center gap-1 overflow-x-auto">
          <button
            type="button"
            onClick={() => setActiveTab("favorites")}
            className={`inline-flex items-center gap-2 px-4 py-3 text-sm font-medium border-b-2 whitespace-nowrap transition ${
              activeTab === "favorites"
                ? "border-rose-600 text-rose-600"
                : "border-transparent text-stone-500 hover:text-zinc-900"
            }`}
          >
            <Heart className={`w-4 h-4 ${favoritePhotos.length > 0 ? "fill-current" : ""}`} />
            Ảnh đã tim ({favoritePhotos.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab("all")}
            className={`inline-flex items-center gap-2 px-4 py-3 text-sm font-medium border-b-2 whitespace-nowrap transition ${
              activeTab === "all"
                ? "border-zinc-900 text-zinc-900"
                : "border-transparent text-stone-500 hover:text-zinc-900"
            }`}
          >
            <Image className="w-4 h-4" />
            Tất cả ảnh ({photos.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab("settings")}
            className={`inline-flex items-center gap-2 px-4 py-3 text-sm font-medium border-b-2 whitespace-nowrap transition ${
              activeTab === "settings"
                ? "border-zinc-900 text-zinc-900"
                : "border-transparent text-stone-500 hover:text-zinc-900"
            }`}
          >
            <Settings className="w-4 h-4" />
            Cài đặt album
          </button>
          <button
            type="button"
            onClick={() => setActiveTab("history")}
            className={`inline-flex items-center gap-2 px-4 py-3 text-sm font-medium border-b-2 whitespace-nowrap transition ${
              activeTab === "history"
                ? "border-zinc-900 text-zinc-900"
                : "border-transparent text-stone-500 hover:text-zinc-900"
            }`}
          >
            <Clock className="w-4 h-4" />
            Lịch sử gửi ({submissions.length})
          </button>
        </div>

        {/* TAB 1: Favorited Photos & Lightroom Export */}
        {activeTab === "favorites" && (
          <div className="space-y-5">
            {/* Export Bar */}
            <div className="bg-white rounded-2xl border border-stone-200 p-4 flex flex-col gap-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-semibold text-zinc-900">
                    Xuất danh sách ảnh để lọc nhanh (Lightroom / Camera Raw / Windows)
                  </h2>
                  <p className="text-xs text-stone-500 mt-0.5">
                    {favoritePhotos.length} ảnh đã tim • {notedPhotos.length} ảnh có ghi chú chỉnh
                    sửa
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => handleCopyLightroom("withExt")}
                  disabled={favoritePhotos.length === 0}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-zinc-900 text-white text-xs font-medium hover:bg-zinc-800 transition disabled:opacity-40"
                >
                  <Copy className="w-3.5 h-3.5" />
                  Copy tên file (LMR_0104.JPG, ...)
                </button>
                <button
                  type="button"
                  onClick={() => handleCopyLightroom("withoutExt")}
                  disabled={favoritePhotos.length === 0}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-stone-300 bg-white text-zinc-800 text-xs font-medium hover:border-zinc-900 transition disabled:opacity-40"
                >
                  <Copy className="w-3.5 h-3.5" />
                  Copy không đuôi / lọc RAW
                </button>
                <button
                  type="button"
                  onClick={() => handleCopyLightroom("windowsSearch")}
                  disabled={favoritePhotos.length === 0}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-stone-300 bg-white text-zinc-800 text-xs font-medium hover:border-zinc-900 transition disabled:opacity-40"
                >
                  <Search className="w-3.5 h-3.5" />
                  Copy lọc Windows Explorer
                </button>
                <a
                  href={`/api/admin/albums/${album.id}/export?format=csv&scope=favorites`}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-emerald-300 bg-emerald-50 text-emerald-800 text-xs font-medium hover:bg-emerald-100 transition"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5" />
                  Tải CSV (Excel)
                </a>
                <a
                  href={`/api/admin/albums/${album.id}/export?format=txt&scope=favorites`}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-stone-300 bg-stone-50 text-stone-800 text-xs font-medium hover:bg-stone-100 transition"
                >
                  <FileText className="w-3.5 h-3.5" />
                  Tải TXT checklist
                </a>
              </div>
            </div>

            {favoritePhotos.length === 0 ? (
              <div className="bg-white rounded-2xl border border-dashed border-stone-300 py-14 text-center">
                <Heart className="w-8 h-8 text-stone-300 mx-auto mb-2" />
                <p className="text-sm font-medium text-stone-700">
                  Khách chưa thả tim ảnh nào
                </p>
                <p className="text-xs text-stone-500 mt-1">
                  Hãy gửi link album cho khách xem và chọn ảnh cần chỉnh sửa.
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                {favoritePhotos.map((p, idx) => (
                  <div
                    key={p.id}
                    className="bg-white rounded-2xl border border-stone-200 overflow-hidden flex flex-col"
                  >
                    <div className="relative aspect-[4/3] bg-stone-100">
                      <PhotoImage
                        slug={album.slug}
                        photoId={p.id}
                        driveFileId={p.drive_file_id}
                        sourceType={p.source_type}
                        customUrl={p.custom_url}
                        alt={p.name}
                        className="w-full h-full"
                      />
                      <span className="absolute top-2.5 left-2.5 px-2 py-0.5 rounded-full bg-zinc-900/75 text-white text-[11px] font-medium">
                        #{idx + 1}
                      </span>
                      <a
                        href={`/api/gallery/${encodeURIComponent(album.slug)}/photos/${p.id}/download`}
                        download={p.name}
                        title="Tải ảnh gốc"
                        className="absolute top-2.5 right-2.5 w-8 h-8 rounded-full bg-black/55 hover:bg-black/80 text-white flex items-center justify-center transition"
                      >
                        <Download className="w-3.5 h-3.5" />
                      </a>
                    </div>
                    <div className="p-3.5 space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-sm font-semibold text-zinc-900 truncate">
                          {p.name}
                        </span>
                        {p.subfolder && (
                          <span className="text-[10px] px-2 py-0.5 rounded-full bg-stone-100 text-stone-600 shrink-0">
                            {p.subfolder}
                          </span>
                        )}
                      </div>
                      {p.retouch_note.trim() ? (
                        <div className="rounded-xl bg-amber-50 border border-amber-200 p-2.5 text-xs text-amber-950 flex items-start gap-2">
                          <MessageSquare className="w-3.5 h-3.5 text-amber-600 shrink-0 mt-0.5" />
                          <span className="leading-relaxed">{p.retouch_note}</span>
                        </div>
                      ) : (
                        <p className="text-xs text-stone-400 italic">Không có ghi chú chỉnh sửa</p>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* TAB 2: All Photos */}
        {activeTab === "all" && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="relative flex-1 min-w-[220px] max-w-sm">
                <Search className="w-4 h-4 text-stone-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Tìm theo tên file, thư mục, ghi chú..."
                  className="w-full pl-9 pr-3 py-2 rounded-xl border border-stone-300 bg-white text-sm focus:border-zinc-900 focus:outline-none"
                />
              </div>
              <p className="text-xs text-stone-500">
                Nhấn biểu tượng ngôi sao trên ảnh để đặt làm ảnh bìa album.
              </p>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-3">
              {visibleAllPhotos.map((p) => {
                const isCover = album.cover_photo_id === p.id;
                return (
                  <div
                    key={p.id}
                    className={`bg-white rounded-xl border overflow-hidden group ${
                      p.is_favorite ? "border-rose-400 ring-1 ring-rose-400" : "border-stone-200"
                    }`}
                  >
                    <div className="relative aspect-square bg-stone-100">
                      <PhotoImage
                        slug={album.slug}
                        photoId={p.id}
                        driveFileId={p.drive_file_id}
                        sourceType={p.source_type}
                        customUrl={p.custom_url}
                        alt={p.name}
                        className="w-full h-full"
                      />
                      <button
                        type="button"
                        onClick={() => handleSetCover(p.id)}
                        title={isCover ? "Đang là ảnh bìa" : "Đặt làm ảnh bìa"}
                        className={`absolute top-2 left-2 w-7 h-7 rounded-full flex items-center justify-center transition ${
                          isCover
                            ? "bg-amber-400 text-zinc-950"
                            : "bg-black/50 text-white opacity-0 group-hover:opacity-100 hover:bg-black/75"
                        }`}
                      >
                        <Star className={`w-3.5 h-3.5 ${isCover ? "fill-current" : ""}`} />
                      </button>
                      {p.is_favorite === 1 && (
                        <span className="absolute top-2 right-2 w-6 h-6 rounded-full bg-rose-600 text-white flex items-center justify-center">
                          <Heart className="w-3 h-3 fill-white" />
                        </span>
                      )}
                    </div>
                    <div className="px-2.5 py-2">
                      <p className="text-[11px] font-medium truncate">{p.name}</p>
                      {p.retouch_note.trim() && (
                        <p className="text-[10px] text-amber-700 truncate mt-0.5">
                          {p.retouch_note}
                        </p>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* TAB 3: Settings */}
        {activeTab === "settings" && (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <form
              onSubmit={handleSaveSettings}
              className="lg:col-span-2 bg-white rounded-2xl border border-stone-200 p-6 space-y-4"
            >
              <h2 className="text-base font-semibold">Thông tin &amp; quyền album</h2>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-stone-700 mb-1.5">
                    Tên album
                  </label>
                  <input
                    type="text"
                    required
                    value={formTitle}
                    onChange={(e) => setFormTitle(e.target.value)}
                    className="w-full px-3.5 py-2.5 rounded-xl border border-stone-300 focus:border-zinc-900 focus:outline-none text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-stone-700 mb-1.5">
                    Tên khách hàng
                  </label>
                  <input
                    type="text"
                    value={formClientName}
                    onChange={(e) => setFormClientName(e.target.value)}
                    className="w-full px-3.5 py-2.5 rounded-xl border border-stone-300 focus:border-zinc-900 focus:outline-none text-sm"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label className="block text-xs font-medium text-stone-700 mb-1.5">
                    Ngày chụp
                  </label>
                  <input
                    type="date"
                    value={formShootDate}
                    onChange={(e) => setFormShootDate(e.target.value)}
                    className="w-full px-3 py-2.5 rounded-xl border border-stone-300 focus:border-zinc-900 focus:outline-none text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-stone-700 mb-1.5">
                    Mã PIN (để trống = tắt)
                  </label>
                  <input
                    type="text"
                    value={formPinCode}
                    onChange={(e) => setFormPinCode(e.target.value)}
                    placeholder="VD: 1234"
                    className="w-full px-3.5 py-2.5 rounded-xl border border-stone-300 focus:border-zinc-900 focus:outline-none text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-stone-700 mb-1.5">
                    Giới hạn ảnh tim
                  </label>
                  <input
                    type="number"
                    min={1}
                    value={formMaxFav}
                    onChange={(e) => setFormMaxFav(e.target.value)}
                    placeholder="Không giới hạn"
                    className="w-full px-3.5 py-2.5 rounded-xl border border-stone-300 focus:border-zinc-900 focus:outline-none text-sm"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-stone-700 mb-1.5">
                  Trạng thái quy trình
                </label>
                <select
                  value={formStatus}
                  onChange={(e) => setFormStatus(e.target.value as AlbumStatus)}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-stone-300 bg-white focus:border-zinc-900 focus:outline-none text-sm"
                >
                  <option value="open">Đang chọn ảnh</option>
                  <option value="submitted">Khách đã gửi chọn</option>
                  <option value="retouching">Đang chỉnh sửa</option>
                  <option value="done">Hoàn thành</option>
                </select>
              </div>

              {!isDemo && (
                <div>
                  <label className="block text-xs font-medium text-stone-700 mb-1.5">
                    Link thư mục Google Drive
                  </label>
                  <input
                    type="text"
                    value={formDriveUrl}
                    onChange={(e) => setFormDriveUrl(e.target.value)}
                    placeholder="https://drive.google.com/drive/folders/..."
                    className="w-full px-3.5 py-2.5 rounded-xl border border-stone-300 focus:border-zinc-900 focus:outline-none text-sm"
                  />
                  <p className="text-[11px] text-stone-400 mt-1">
                    Nếu đổi sang folder khác, bấm Lưu thay đổi rồi bấm Đồng bộ Drive.
                  </p>
                </div>
              )}

              <div>
                <label className="block text-xs font-medium text-stone-700 mb-1.5">
                  Lời giới thiệu / hướng dẫn
                </label>
                <textarea
                  rows={3}
                  value={formDescription}
                  onChange={(e) => setFormDescription(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-stone-300 focus:border-zinc-900 focus:outline-none text-sm resize-none"
                />
              </div>

              <div className="space-y-2.5 pt-1">
                <label className="flex items-center gap-2.5 text-sm cursor-pointer">
                  <input
                    type="checkbox"
                    checked={formAllowDownload}
                    onChange={(e) => setFormAllowDownload(e.target.checked)}
                    className="w-4 h-4 rounded accent-zinc-900"
                  />
                  <span>Cho phép khách tải ảnh gốc &amp; tải ZIP</span>
                </label>
                <label className="flex items-center gap-2.5 text-sm cursor-pointer">
                  <input
                    type="checkbox"
                    checked={formIsLocked}
                    onChange={(e) => setFormIsLocked(e.target.checked)}
                    className="w-4 h-4 rounded accent-zinc-900"
                  />
                  <span>Khóa chọn ảnh (ngăn khách thả/bỏ tim hoặc sửa ghi chú)</span>
                </label>
                {!isDemo && (
                  <>
                    <label className="flex items-center gap-2.5 text-sm cursor-pointer">
                      <input
                        type="checkbox"
                        checked={formIncludeSubfolders}
                        onChange={(e) => setFormIncludeSubfolders(e.target.checked)}
                        className="w-4 h-4 rounded accent-zinc-900"
                      />
                      <span>Quét cả thư mục con khi đồng bộ lại Drive</span>
                    </label>
                    <label className="flex items-center gap-2.5 text-sm cursor-pointer">
                      <input
                        type="checkbox"
                        checked={formAutoSync}
                        onChange={(e) => setFormAutoSync(e.target.checked)}
                        className="w-4 h-4 rounded accent-zinc-900"
                      />
                      <span>
                        Tự động đồng bộ ảnh mới từ Google Drive (đọc trực tiếp qua Edge Cache 45
                        giây — không tốn lượt ghi D1)
                      </span>
                    </label>
                  </>
                )}
              </div>

              <div className="pt-2">
                <button
                  type="submit"
                  disabled={savingSettings}
                  className="px-5 py-2.5 rounded-xl bg-zinc-900 text-white text-sm font-medium hover:bg-zinc-800 transition disabled:opacity-50"
                >
                  {savingSettings ? "Đang lưu..." : "Lưu thay đổi"}
                </button>
              </div>
            </form>

            {/* Danger Zone */}
            <div className="space-y-4">
              {!isDemo && album.drive_folder_url && (
                <div className="bg-white rounded-2xl border border-stone-200 p-5 space-y-2">
                  <h3 className="text-sm font-semibold">Nguồn Google Drive</h3>
                  <a
                    href={album.drive_folder_url}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1.5 text-xs text-sky-700 hover:underline break-all"
                  >
                    {album.drive_folder_url}
                    <ExternalLink className="w-3 h-3 shrink-0" />
                  </a>
                </div>
              )}

              <div className="bg-rose-50/60 rounded-2xl border border-rose-200 p-5 space-y-3">
                <h3 className="text-sm font-semibold text-rose-800">Xóa album</h3>
                <p className="text-xs text-rose-700/80 leading-relaxed">
                  Xóa album sẽ gỡ bỏ danh sách ảnh đã lưu trên web và lịch sử tim/ghi chú.{" "}
                  <strong>Ảnh gốc trên Google Drive KHÔNG bị xóa.</strong>
                </p>
                <button
                  type="button"
                  onClick={handleDeleteAlbum}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-rose-600 text-white text-xs font-medium hover:bg-rose-700 transition"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Xóa album này
                </button>
              </div>
            </div>
          </div>
        )}

        {/* TAB 4: Submission History */}
        {activeTab === "history" && (
          <div className="space-y-3">
            {submissions.length === 0 ? (
              <div className="bg-white rounded-2xl border border-dashed border-stone-300 py-14 text-center text-sm text-stone-500">
                Chưa có lượt gửi danh sách nào từ khách hàng.
              </div>
            ) : (
              submissions.map((sub) => {
                let items: Array<{ name: string; note?: string }> = [];
                try {
                  items = JSON.parse(sub.photo_names_json) as Array<{
                    name: string;
                    note?: string;
                  }>;
                } catch {
                  items = [];
                }
                return (
                  <div
                    key={sub.id}
                    className="bg-white rounded-2xl border border-stone-200 p-5 space-y-3"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <p className="text-sm font-semibold text-zinc-900">
                          {sub.client_name} •{" "}
                          <span className="text-rose-600">{sub.favorite_count} ảnh đã chọn</span>
                        </p>
                        <p className="text-xs text-stone-500 mt-0.5">
                          {formatDateTimeVi(sub.created_at)}
                        </p>
                      </div>
                    </div>
                    {sub.client_message && (
                      <p className="text-xs text-stone-700 bg-stone-50 rounded-xl px-3 py-2 border border-stone-200">
                        &ldquo;{sub.client_message}&rdquo;
                      </p>
                    )}
                    <div className="flex flex-wrap gap-1.5">
                      {items.map((it, idx) => (
                        <span
                          key={`${it.name}-${idx}`}
                          title={it.note || undefined}
                          className={`text-[11px] px-2 py-0.5 rounded-md border ${
                            it.note
                              ? "bg-amber-50 border-amber-200 text-amber-900"
                              : "bg-stone-50 border-stone-200 text-stone-700"
                          }`}
                        >
                          {it.name}
                          {it.note ? " *" : ""}
                        </span>
                      ))}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        )}
      </main>
    </div>
  );
}
