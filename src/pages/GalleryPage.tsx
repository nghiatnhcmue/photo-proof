import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useParams, useSearchParams } from "react-router-dom";
import {
  CheckCircle2,
  Download,
  FileArchive,
  Heart,
  Loader2,
  Lock,
  MessageSquare,
  Moon,
  RefreshCw,
  Search,
  Send,
  Sun,
  X,
  FolderOpen,
} from "lucide-react";
import type { PhotoItem, PublicGalleryOpenResponse, PublicGalleryResponse } from "../types";
import { apiJson, ApiError, formatDateTimeVi, formatDateVi } from "../lib/api";
import { downloadPhotosAsZip, type ZipProgress } from "../lib/zipDownload";
import { PhotoImage } from "../components/PhotoImage";
import { Lightbox } from "../components/Lightbox";
import { ZipProgressModal } from "../components/ZipProgressModal";
import { useToast } from "../components/Toast";

type FilterMode = "all" | "favorites" | "noted";

export function GalleryPage() {
  const { slug = "" } = useParams();
  const [searchParams] = useSearchParams();
  const asClient = searchParams.get("asClient") === "1";
  const { showToast } = useToast();

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [data, setData] = useState<PublicGalleryResponse | null>(null);

  // PIN gate state
  const [pinInput, setPinInput] = useState("");
  const [pinError, setPinError] = useState<string | null>(null);
  const [unlocking, setUnlocking] = useState(false);

  // Gallery UI state
  const [dark, setDark] = useState(false);
  const [filterMode, setFilterMode] = useState<FilterMode>("all");
  const [activeSubfolder, setActiveSubfolder] = useState<string>("__all__");
  const [searchQuery, setSearchQuery] = useState("");
  const [lightboxPhotoId, setLightboxPhotoId] = useState<string | null>(null);
  const [popHeartId, setPopHeartId] = useState<string | null>(null);

  // ZIP Download state
  const [zipMenuOpen, setZipMenuOpen] = useState(false);
  const [zipProgress, setZipProgress] = useState<ZipProgress | null>(null);
  const [zipLabel, setZipLabel] = useState("");
  const zipAbortRef = useRef<AbortController | null>(null);

  // Submit Selection Modal
  const [submitOpen, setSubmitOpen] = useState(false);
  const [clientNameDraft, setClientNameDraft] = useState("");
  const [clientMsgDraft, setClientMsgDraft] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const lastPollAtRef = useRef<number>(Date.now());
  const photoCountRef = useRef<number>(0);

  const loadGallery = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = asClient ? "?asClient=1" : "";
      const res = await apiJson<PublicGalleryResponse>(
        `/api/gallery/${encodeURIComponent(slug)}${qs}`
      );
      setData(res);
      lastPollAtRef.current = Date.now();
      if (!res.requiresPin) {
        photoCountRef.current = res.photos.length;
        setClientNameDraft(res.album.submitted_by || res.album.client_name || "");
        setClientMsgDraft(res.album.client_message || "");
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Không thể tải album.");
    } finally {
      setLoading(false);
    }
  }, [slug, asClient]);

  const silentRefresh = useCallback(
    async (manual = false) => {
      if (manual) setRefreshing(true);
      try {
        const params = new URLSearchParams();
        if (asClient) params.set("asClient", "1");
        if (manual) params.set("refresh", "1");
        const qs = params.toString() ? `?${params.toString()}` : "";
        const res = await apiJson<PublicGalleryResponse>(
          `/api/gallery/${encodeURIComponent(slug)}${qs}`
        );
        lastPollAtRef.current = Date.now();
        if (res.requiresPin) return;
        const prevCount = photoCountRef.current;
        const added = res.sync?.added ?? Math.max(0, res.photos.length - prevCount);
        photoCountRef.current = res.photos.length;
        setData(res);
        if (added > 0) {
          showToast(`Vừa cập nhật thêm +${added} ảnh mới!`);
        } else if (manual) {
          showToast("Album đã là mới nhất.", "info");
        }
      } catch {
        if (manual) {
          showToast("Không thể kiểm tra ảnh mới lúc này.", "error");
        }
      } finally {
        if (manual) setRefreshing(false);
      }
    },
    [slug, asClient, showToast]
  );

  useEffect(() => {
    void loadGallery();
  }, [loadGallery]);

  async function handleUnlock(e: React.FormEvent) {
    e.preventDefault();
    if (!pinInput.trim()) return;
    setUnlocking(true);
    setPinError(null);
    try {
      await apiJson(`/api/gallery/${encodeURIComponent(slug)}/unlock`, {
        method: "POST",
        body: JSON.stringify({ pin: pinInput.trim() }),
      });
      await loadGallery();
    } catch (err) {
      setPinError(err instanceof ApiError ? err.message : "Mã PIN không đúng.");
    } finally {
      setUnlocking(false);
    }
  }

  const openData = data && !data.requiresPin ? (data as PublicGalleryOpenResponse) : null;
  const photos = openData?.photos ?? [];

  // Silent background auto-sync polling every 60s when tab is visible
  const shouldPoll = Boolean(
    openData && openData.album.auto_sync && !openData.album.is_demo && openData.album.status !== "done"
  );
  useEffect(() => {
    if (!shouldPoll) return;
    const interval = window.setInterval(() => {
      if (document.visibilityState === "visible") {
        void silentRefresh(false);
      }
    }, 60_000);
    const onVis = () => {
      if (document.visibilityState === "visible" && Date.now() - lastPollAtRef.current > 45_000) {
        void silentRefresh(false);
      }
    };
    document.addEventListener("visibilitychange", onVis);
    return () => {
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [shouldPoll, silentRefresh]);

  const favoriteCount = useMemo(
    () => photos.filter((p) => p.is_favorite === 1).length,
    [photos]
  );
  const notedCount = useMemo(
    () => photos.filter((p) => p.retouch_note.trim().length > 0).length,
    [photos]
  );

  const filteredPhotos = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return photos.filter((p) => {
      if (filterMode === "favorites" && !p.is_favorite) return false;
      if (filterMode === "noted" && !p.retouch_note.trim()) return false;
      if (activeSubfolder !== "__all__" && p.subfolder !== activeSubfolder) return false;
      if (q && !p.name.toLowerCase().includes(q) && !p.retouch_note.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [photos, filterMode, activeSubfolder, searchQuery]);

  const lightboxIndex = useMemo(() => {
    if (!lightboxPhotoId) return -1;
    return filteredPhotos.findIndex((p) => p.id === lightboxPhotoId);
  }, [filteredPhotos, lightboxPhotoId]);

  const handleToggleFavorite = useCallback(
    async (photo: PhotoItem) => {
      if (!openData) return;
      if (openData.album.is_locked) {
        showToast("Album đã được nhiếp ảnh gia khóa chọn ảnh.", "info");
        return;
      }
      const nextFav = photo.is_favorite ? 0 : 1;

      if (
        nextFav === 1 &&
        openData.album.max_favorites &&
        favoriteCount >= openData.album.max_favorites
      ) {
        showToast(
          `Đã đạt giới hạn tối đa ${openData.album.max_favorites} ảnh trong gói chụp.`,
          "error"
        );
        return;
      }

      // Optimistic update
      setData((prev) => {
        if (!prev || prev.requiresPin) return prev;
        return {
          ...prev,
          photos: prev.photos.map((p) =>
            p.id === photo.id ? { ...p, is_favorite: nextFav } : p
          ),
        };
      });
      if (nextFav === 1) {
        setPopHeartId(photo.id);
        window.setTimeout(() => setPopHeartId(null), 380);
      }

      try {
        const res = await apiJson<{ photo: PhotoItem }>(
          `/api/gallery/${encodeURIComponent(slug)}/photos/${photo.id}`,
          {
            method: "PATCH",
            body: JSON.stringify({ is_favorite: Boolean(nextFav) }),
          }
        );
        setData((prev) => {
          if (!prev || prev.requiresPin || !res.photo) return prev;
          return {
            ...prev,
            photos: prev.photos.map((p) => (p.id === photo.id ? res.photo : p)),
          };
        });
      } catch (err) {
        // Revert optimistic update
        setData((prev) => {
          if (!prev || prev.requiresPin) return prev;
          return {
            ...prev,
            photos: prev.photos.map((p) =>
              p.id === photo.id ? { ...p, is_favorite: photo.is_favorite } : p
            ),
          };
        });
        showToast(err instanceof ApiError ? err.message : "Không thể cập nhật ảnh.", "error");
      }
    },
    [openData, favoriteCount, slug, showToast]
  );

  const handleSaveNote = useCallback(
    async (photoId: string, note: string) => {
      try {
        const res = await apiJson<{ photo: PhotoItem }>(
          `/api/gallery/${encodeURIComponent(slug)}/photos/${photoId}`,
          {
            method: "PATCH",
            body: JSON.stringify({ retouch_note: note }),
          }
        );
        setData((prev) => {
          if (!prev || prev.requiresPin || !res.photo) return prev;
          return {
            ...prev,
            photos: prev.photos.map((p) => (p.id === photoId ? res.photo : p)),
          };
        });
        showToast("Đã lưu ghi chú chỉnh sửa cho ảnh.");
      } catch (err) {
        showToast(err instanceof ApiError ? err.message : "Không thể lưu ghi chú.", "error");
        throw err;
      }
    },
    [slug, showToast]
  );

  async function handleStartZip(scope: "favorites" | "all") {
    if (!openData) return;
    setZipMenuOpen(false);
    const list =
      scope === "favorites" ? photos.filter((p) => p.is_favorite === 1) : photos;
    if (list.length === 0) {
      showToast("Chưa có ảnh nào để tải.", "info");
      return;
    }
    const label =
      scope === "favorites"
        ? `Đang tải ${list.length} ảnh đã tim`
        : `Đang tải toàn bộ ${list.length} ảnh`;
    const zipName = `${openData.album.slug}-${scope === "favorites" ? "da-tim" : "tat-ca"}.zip`;

    const controller = new AbortController();
    zipAbortRef.current = controller;
    setZipLabel(label);
    setZipProgress({ completed: 0, total: list.length, failed: 0, currentFile: list[0].name });

    try {
      const result = await downloadPhotosAsZip({
        slug: openData.album.slug,
        photos: list,
        zipFilename: zipName,
        signal: controller.signal,
        onProgress: setZipProgress,
      });
      if (result.failed > 0) {
        showToast(
          `Đã tạo ZIP (${result.succeeded} thành công, ${result.failed} lỗi).`,
          "info"
        );
      } else {
        showToast(`Đã tải xong ${result.succeeded} ảnh dạng ZIP.`);
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") {
        showToast("Đã hủy tải ZIP.", "info");
      } else {
        showToast(
          err instanceof Error ? err.message : "Không thể đóng gói file ZIP.",
          "error"
        );
      }
    } finally {
      setZipProgress(null);
      zipAbortRef.current = null;
    }
  }

  async function handleSubmitSelection(e: React.FormEvent) {
    e.preventDefault();
    if (!openData || submitting) return;
    setSubmitting(true);
    try {
      const res = await apiJson<{
        submitted_at: string;
        submitted_by: string;
        client_message: string;
      }>(`/api/gallery/${encodeURIComponent(slug)}/submit`, {
        method: "POST",
        body: JSON.stringify({
          clientName: clientNameDraft.trim(),
          clientMessage: clientMsgDraft.trim(),
        }),
      });
      setData((prev) => {
        if (!prev || prev.requiresPin) return prev;
        return {
          ...prev,
          album: {
            ...prev.album,
            status: "submitted",
            submitted_at: res.submitted_at,
            submitted_by: res.submitted_by,
            client_message: res.client_message,
          },
        };
      });
      setSubmitOpen(false);
      showToast("Đã gửi danh sách ảnh chọn cho nhiếp ảnh gia! Cảm ơn bạn.");
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : "Không thể gửi danh sách.", "error");
    } finally {
      setSubmitting(false);
    }
  }

  if (loading) {
    return (
      <div className="min-h-screen bg-[#FAF9F7] flex flex-col items-center justify-center gap-3 text-stone-500">
        <Loader2 className="w-6 h-6 animate-spin" />
        <p className="text-sm">Đang mở album ảnh...</p>
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="min-h-screen bg-[#FAF9F7] flex flex-col items-center justify-center p-6 text-center">
        <h1 className="font-display text-3xl font-semibold text-zinc-900">
          Không tìm thấy album
        </h1>
        <p className="text-sm text-stone-500 mt-2 max-w-sm">
          {error || "Đường dẫn album không đúng hoặc đã bị gỡ bỏ."}
        </p>
        <a
          href="/"
          className="mt-6 px-5 py-2.5 rounded-full bg-zinc-900 text-white text-sm font-medium hover:bg-zinc-800 transition"
        >
          Về trang chủ
        </a>
      </div>
    );
  }

  // PIN Unlock Screen
  if (data.requiresPin) {
    const cover = data.album.cover_photo;
    const coverSrc = cover
      ? cover.source_type === "demo" && cover.custom_url
        ? cover.custom_url
        : `/api/gallery/${encodeURIComponent(data.album.slug)}/photos/${cover.id}/image?size=preview`
      : null;

    return (
      <div className="min-h-screen relative flex items-center justify-center p-6 bg-zinc-950 text-white overflow-hidden">
        {coverSrc && (
          <img
            src={coverSrc}
            alt=""
            className="absolute inset-0 w-full h-full object-cover opacity-35 blur-md scale-105"
          />
        )}
        <div className="absolute inset-0 bg-gradient-to-b from-black/60 via-black/50 to-black/80" />

        <div className="relative z-10 w-full max-w-md rounded-3xl bg-zinc-950/70 backdrop-blur-xl border border-white/15 p-8 text-center shadow-2xl">
          <p className="text-[11px] uppercase tracking-[0.22em] text-zinc-400">
            {data.studio.studioName}
          </p>
          <h1 className="font-display text-4xl font-semibold mt-3 leading-tight">
            {data.album.title}
          </h1>
          {(data.album.client_name || data.album.shoot_date) && (
            <p className="text-sm text-zinc-300 mt-1.5">
              {[data.album.client_name, data.album.shoot_date ? formatDateVi(data.album.shoot_date) : ""]
                .filter(Boolean)
                .join(" • ")}
            </p>
          )}

          <div className="w-11 h-11 rounded-full bg-white/10 border border-white/15 flex items-center justify-center mx-auto mt-6">
            <Lock className="w-5 h-5 text-amber-300" />
          </div>
          <p className="text-xs text-zinc-300 mt-3">
            Album riêng tư. Nhập mã PIN do nhiếp ảnh gia gửi để xem ảnh.
          </p>

          <form onSubmit={handleUnlock} className="mt-5 space-y-3">
            <input
              type="password"
              value={pinInput}
              onChange={(e) => setPinInput(e.target.value)}
              placeholder="Nhập mã PIN..."
              autoFocus
              className="w-full px-4 py-3 rounded-xl bg-white/10 border border-white/20 focus:border-amber-300 focus:outline-none text-center text-lg tracking-[0.3em] placeholder:tracking-normal placeholder:text-sm placeholder:text-zinc-400"
            />
            {pinError && <p className="text-xs text-rose-400">{pinError}</p>}
            <button
              type="submit"
              disabled={unlocking || !pinInput.trim()}
              className="w-full py-3 rounded-xl bg-white text-zinc-950 font-medium text-sm hover:bg-amber-100 transition disabled:opacity-50"
            >
              {unlocking ? "Đang kiểm tra..." : "Mở album"}
            </button>
          </form>
        </div>
      </div>
    );
  }

  const { album, studio, subfolders } = data;
  const cover = album.cover_photo;
  const heroBg = cover
    ? cover.source_type === "demo" && cover.custom_url
      ? cover.custom_url
      : `https://lh3.googleusercontent.com/d/${encodeURIComponent(cover.drive_file_id)}=w2000`
    : null;

  return (
    <div
      className={`min-h-screen transition-colors duration-300 ${
        dark ? "bg-[#101012] text-zinc-100" : "bg-[#FAF9F7] text-[#18181B]"
      }`}
    >
      {/* Editorial Full-Bleed Hero */}
      <section className="relative h-[58vh] min-h-[380px] max-h-[600px] w-full overflow-hidden bg-zinc-900 flex items-end justify-center text-white">
        {heroBg && (
          <img
            src={heroBg}
            alt={album.title}
            referrerPolicy="no-referrer"
            onError={(e) => {
              if (cover) {
                e.currentTarget.src = `/api/gallery/${encodeURIComponent(album.slug)}/photos/${cover.id}/image?size=preview`;
              }
            }}
            className="absolute inset-0 w-full h-full object-cover"
          />
        )}
        <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/30 to-black/25" />

        <div className="relative z-10 text-center px-6 pb-12 max-w-3xl mx-auto">
          <p className="text-[11px] uppercase tracking-[0.26em] text-white/80 mb-3">
            {studio.studioName}
          </p>
          <h1 className="font-display text-4xl sm:text-5xl md:text-6xl font-semibold leading-[1.08] tracking-tight">
            {album.title}
          </h1>
          <div className="mt-3 flex flex-wrap items-center justify-center gap-x-3 gap-y-1 text-xs sm:text-sm text-white/85">
            {album.client_name && <span>{album.client_name}</span>}
            {album.shoot_date && <span>• {formatDateVi(album.shoot_date)}</span>}
            <span>• {photos.length} ảnh</span>
          </div>
          {album.description && (
            <p className="mt-3 text-xs sm:text-sm text-white/75 max-w-xl mx-auto leading-relaxed">
              {album.description}
            </p>
          )}
        </div>
      </section>

      {/* Submitted / Locked Banner */}
      {(album.is_locked || album.status === "submitted") && (
        <div
          className={`border-b ${
            album.is_locked
              ? dark
                ? "bg-amber-950/50 border-amber-800/60 text-amber-200"
                : "bg-amber-50 border-amber-200 text-amber-900"
              : dark
              ? "bg-emerald-950/45 border-emerald-800/60 text-emerald-200"
              : "bg-emerald-50 border-emerald-200 text-emerald-900"
          }`}
        >
          <div className="max-w-[1440px] mx-auto px-4 sm:px-6 py-2.5 flex items-center justify-center gap-2 text-xs sm:text-sm text-center">
            {album.is_locked ? (
              <>
                <Lock className="w-4 h-4 shrink-0" />
                <span>
                  Album đã được nhiếp ảnh gia khóa chọn ảnh để tiến hành chỉnh sửa.
                </span>
              </>
            ) : (
              <>
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>
                  Bạn đã gửi <strong>{favoriteCount} ảnh đã tim</strong>
                  {album.submitted_at ? ` lúc ${formatDateTimeVi(album.submitted_at)}` : ""}. Bạn vẫn
                  có thể điều chỉnh và gửi cập nhật lại nếu chưa bị khóa.
                </span>
              </>
            )}
          </div>
        </div>
      )}

      {/* Sticky Toolbar */}
      <header
        className={`sticky top-0 z-40 border-b backdrop-blur-xl transition-colors ${
          dark
            ? "bg-[#101012]/90 border-white/10"
            : "bg-[#FAF9F7]/92 border-stone-200"
        }`}
      >
        <div className="max-w-[1440px] mx-auto px-4 sm:px-6 py-3 flex flex-wrap items-center justify-between gap-3">
          {/* Left: Filter Tabs */}
          <div className="flex items-center gap-1.5 overflow-x-auto max-w-full pb-0.5 sm:pb-0">
            <button
              type="button"
              onClick={() => setFilterMode("all")}
              className={`px-3.5 py-1.5 rounded-full text-xs font-medium whitespace-nowrap transition ${
                filterMode === "all"
                  ? dark
                    ? "bg-white text-zinc-950"
                    : "bg-zinc-900 text-white"
                  : dark
                  ? "text-zinc-300 hover:bg-white/10"
                  : "text-stone-600 hover:bg-stone-200/70"
              }`}
            >
              Tất cả ({photos.length})
            </button>
            <button
              type="button"
              onClick={() => setFilterMode("favorites")}
              className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-medium whitespace-nowrap transition ${
                filterMode === "favorites"
                  ? "bg-rose-600 text-white"
                  : dark
                  ? "text-zinc-300 hover:bg-white/10"
                  : "text-stone-600 hover:bg-stone-200/70"
              }`}
            >
              <Heart className={`w-3.5 h-3.5 ${favoriteCount > 0 ? "fill-current" : ""}`} />
              Đã tim ({favoriteCount}
              {album.max_favorites ? `/${album.max_favorites}` : ""})
            </button>
            <button
              type="button"
              onClick={() => setFilterMode("noted")}
              className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-medium whitespace-nowrap transition ${
                filterMode === "noted"
                  ? "bg-amber-500 text-zinc-950"
                  : dark
                  ? "text-zinc-300 hover:bg-white/10"
                  : "text-stone-600 hover:bg-stone-200/70"
              }`}
            >
              <MessageSquare className="w-3.5 h-3.5" />
              Có ghi chú ({notedCount})
            </button>
          </div>

          {/* Right: Search, Theme, ZIP Download, Submit */}
          <div className="flex items-center gap-2 ml-auto">
            <div className="relative hidden md:block">
              <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-zinc-400" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Tìm tên ảnh..."
                className={`pl-8 pr-3 py-1.5 rounded-full text-xs border focus:outline-none w-44 transition ${
                  dark
                    ? "bg-zinc-900 border-white/15 text-white focus:border-white/40 placeholder:text-zinc-500"
                    : "bg-white border-stone-200 text-zinc-900 focus:border-zinc-500 placeholder:text-stone-400"
                }`}
              />
            </div>

            {album.auto_sync && !album.is_demo && (
              <button
                type="button"
                onClick={() => void silentRefresh(true)}
                disabled={refreshing}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium border transition ${
                  dark
                    ? "border-white/15 hover:bg-white/10 text-emerald-300"
                    : "border-emerald-200 bg-emerald-50/70 hover:bg-emerald-100 text-emerald-800"
                } disabled:opacity-60`}
                title="Tự động cập nhật ảnh mới từ Google Drive (bấm để kiểm tra ngay)"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? "animate-spin" : ""}`} />
                <span className="hidden sm:inline">Cập nhật</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => setDark((d) => !d)}
              className={`p-2 rounded-full border transition ${
                dark
                  ? "border-white/15 hover:bg-white/10 text-amber-300"
                  : "border-stone-200 hover:bg-stone-200/70 text-stone-700"
              }`}
              title={dark ? "Chuyển nền sáng" : "Chuyển nền tối (Darkroom)"}
            >
              {dark ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>

            {album.allow_download && (
              <div className="relative">
                <button
                  type="button"
                  onClick={() => setZipMenuOpen((v) => !v)}
                  disabled={Boolean(zipProgress)}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium border transition ${
                    dark
                      ? "border-white/20 hover:bg-white/10 text-white"
                      : "border-stone-300 bg-white hover:border-zinc-900 text-zinc-800"
                  } disabled:opacity-50`}
                >
                  <FileArchive className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Tải ZIP</span>
                </button>
                {zipMenuOpen && (
                  <>
                    <div
                      className="fixed inset-0 z-10"
                      onClick={() => setZipMenuOpen(false)}
                    />
                    <div
                      className={`absolute right-0 mt-2 w-56 z-20 rounded-2xl border shadow-xl p-1.5 text-xs ${
                        dark
                          ? "bg-zinc-900 border-white/15 text-zinc-200"
                          : "bg-white border-stone-200 text-zinc-800"
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => handleStartZip("favorites")}
                        disabled={favoriteCount === 0}
                        className={`w-full text-left px-3 py-2.5 rounded-xl flex items-center justify-between transition disabled:opacity-40 ${
                          dark ? "hover:bg-white/10" : "hover:bg-stone-100"
                        }`}
                      >
                        <span className="flex items-center gap-2">
                          <Heart className="w-3.5 h-3.5 text-rose-500" />
                          Tải ảnh đã tim
                        </span>
                        <span className="font-semibold">{favoriteCount}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleStartZip("all")}
                        className={`w-full text-left px-3 py-2.5 rounded-xl flex items-center justify-between transition ${
                          dark ? "hover:bg-white/10" : "hover:bg-stone-100"
                        }`}
                      >
                        <span className="flex items-center gap-2">
                          <Download className="w-3.5 h-3.5" />
                          Tải toàn bộ album
                        </span>
                        <span className="font-semibold">{photos.length}</span>
                      </button>
                    </div>
                  </>
                )}
              </div>
            )}

            {!album.is_locked && (
              <button
                type="button"
                onClick={() => {
                  if (favoriteCount === 0) {
                    showToast("Hãy thả tim ít nhất 1 ảnh trước khi gửi danh sách nhé!", "info");
                    return;
                  }
                  setSubmitOpen(true);
                }}
                className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-full text-xs font-medium bg-rose-600 text-white hover:bg-rose-500 transition shadow-sm"
              >
                <Send className="w-3.5 h-3.5" />
                <span>Gửi chọn ({favoriteCount})</span>
              </button>
            )}
          </div>
        </div>

        {/* Subfolder filter pills */}
        {subfolders.length > 0 && (
          <div className="max-w-[1440px] mx-auto px-4 sm:px-6 pb-2.5 flex items-center gap-1.5 overflow-x-auto">
            <FolderOpen className="w-3.5 h-3.5 text-zinc-400 shrink-0 mr-1" />
            <button
              type="button"
              onClick={() => setActiveSubfolder("__all__")}
              className={`px-3 py-1 rounded-full text-[11px] font-medium whitespace-nowrap transition ${
                activeSubfolder === "__all__"
                  ? dark
                    ? "bg-white/20 text-white"
                    : "bg-stone-200 text-zinc-900"
                  : dark
                  ? "text-zinc-400 hover:text-white"
                  : "text-stone-500 hover:text-zinc-900"
              }`}
            >
              Tất cả thư mục
            </button>
            {subfolders.map((sf) => (
              <button
                key={sf}
                type="button"
                onClick={() => setActiveSubfolder(sf)}
                className={`px-3 py-1 rounded-full text-[11px] font-medium whitespace-nowrap transition ${
                  activeSubfolder === sf
                    ? dark
                      ? "bg-white/20 text-white"
                      : "bg-stone-200 text-zinc-900"
                    : dark
                    ? "text-zinc-400 hover:text-white"
                    : "text-stone-500 hover:text-zinc-900"
                }`}
              >
                {sf}
              </button>
            ))}
          </div>
        )}
      </header>

      {/* Photo Grid */}
      <main className="max-w-[1440px] mx-auto px-3 sm:px-6 py-6 sm:py-8">
        {photos.length === 0 ? (
          <div className="py-24 text-center max-w-md mx-auto">
            <div
              className={`w-14 h-14 rounded-2xl mx-auto mb-4 flex items-center justify-center ${
                dark ? "bg-white/10 text-emerald-300" : "bg-stone-100 text-emerald-700"
              }`}
            >
              <RefreshCw className={`w-6 h-6 ${refreshing ? "animate-spin" : ""}`} />
            </div>
            <h2 className="font-display text-3xl font-semibold">
              Đang chờ ảnh từ nhiếp ảnh gia
            </h2>
            <p className={`text-sm mt-2 leading-relaxed ${dark ? "text-zinc-400" : "text-stone-500"}`}>
              Nhiếp ảnh gia đang tải ảnh lên Google Drive. Trang sẽ{" "}
              <strong>tự động cập nhật ngay khi có ảnh mới</strong>, bạn không cần xin link khác.
            </p>
            {album.auto_sync && !album.is_demo && (
              <button
                type="button"
                onClick={() => void silentRefresh(true)}
                disabled={refreshing}
                className={`mt-5 inline-flex items-center gap-2 px-5 py-2.5 rounded-full text-xs font-medium transition ${
                  dark
                    ? "bg-white text-zinc-950 hover:bg-zinc-200"
                    : "bg-zinc-900 text-white hover:bg-zinc-800"
                } disabled:opacity-60`}
              >
                <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? "animate-spin" : ""}`} />
                {refreshing ? "Đang kiểm tra..." : "Kiểm tra ảnh mới ngay"}
              </button>
            )}
          </div>
        ) : filteredPhotos.length === 0 ? (
          <div className="py-24 text-center">
            <p className={`text-sm ${dark ? "text-zinc-400" : "text-stone-500"}`}>
              Không có ảnh nào khớp với bộ lọc hiện tại.
            </p>
            <button
              type="button"
              onClick={() => {
                setFilterMode("all");
                setActiveSubfolder("__all__");
                setSearchQuery("");
              }}
              className={`mt-3 text-xs underline ${dark ? "text-zinc-200" : "text-zinc-800"}`}
            >
              Xem tất cả ảnh
            </button>
          </div>
        ) : (
          <div className="masonry-grid">
            {filteredPhotos.map((photo) => {
              const isFav = Boolean(photo.is_favorite);
              const hasNote = Boolean(photo.retouch_note.trim());
              const aspectStyle =
                photo.width > 0 && photo.height > 0
                  ? { aspectRatio: `${photo.width} / ${photo.height}` }
                  : { aspectRatio: "3 / 4" };

              return (
                <div
                  key={photo.id}
                  className={`masonry-item group relative rounded-xl overflow-hidden cursor-pointer transition ring-1 ${
                    isFav
                      ? "ring-rose-500 ring-2"
                      : dark
                      ? "ring-white/10 hover:ring-white/25"
                      : "ring-stone-200/80 hover:ring-stone-400"
                  }`}
                  onClick={() => setLightboxPhotoId(photo.id)}
                >
                  <div style={aspectStyle} className="w-full">
                    <PhotoImage
                      slug={album.slug}
                      photoId={photo.id}
                      driveFileId={photo.drive_file_id}
                      sourceType={photo.source_type}
                      customUrl={photo.custom_url}
                      alt={photo.name}
                      size="thumb"
                      dark={dark}
                      className="w-full h-full"
                    />
                  </div>

                  {/* Top-left Note badge */}
                  {hasNote && (
                    <div
                      className="absolute top-2.5 left-2.5 z-10 inline-flex items-center gap-1 px-2 py-1 rounded-full bg-amber-400 text-zinc-950 text-[10px] font-semibold shadow-md"
                      title={photo.retouch_note}
                    >
                      <MessageSquare className="w-3 h-3" />
                      <span>Có ghi chú</span>
                    </div>
                  )}

                  {/* Top-right Heart Button */}
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      void handleToggleFavorite(photo);
                    }}
                    disabled={album.is_locked}
                    aria-label={isFav ? "Bỏ tim" : "Thả tim"}
                    className={`absolute top-2.5 right-2.5 z-10 w-9 h-9 rounded-full flex items-center justify-center backdrop-blur-md transition shadow-md ${
                      isFav
                        ? "bg-rose-600 text-white"
                        : "bg-black/45 text-white hover:bg-black/70 opacity-90 sm:opacity-0 sm:group-hover:opacity-100"
                    } ${popHeartId === photo.id ? "animate-heart-pop" : ""} ${
                      album.is_locked ? "cursor-default" : ""
                    }`}
                  >
                    <Heart className={`w-4 h-4 ${isFav ? "fill-white" : ""}`} />
                  </button>

                  {/* Bottom gradient bar with filename + quick download */}
                  <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/75 via-black/30 to-transparent px-3 pb-2.5 pt-8 flex items-end justify-between gap-2 opacity-100 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity">
                    <div className="min-w-0">
                      <p className="text-[11px] font-medium text-white truncate">{photo.name}</p>
                      {hasNote && (
                        <p className="text-[10px] text-amber-200 truncate">{photo.retouch_note}</p>
                      )}
                    </div>
                    {album.allow_download && (
                      <a
                        href={`/api/gallery/${encodeURIComponent(album.slug)}/photos/${photo.id}/download`}
                        download={photo.name}
                        onClick={(e) => e.stopPropagation()}
                        title="Tải ảnh gốc"
                        className="w-7 h-7 rounded-full bg-white/20 hover:bg-white/35 backdrop-blur-sm flex items-center justify-center text-white shrink-0 transition"
                      >
                        <Download className="w-3.5 h-3.5" />
                      </a>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </main>

      <footer
        className={`py-8 text-center text-xs ${
          dark ? "text-zinc-500" : "text-stone-400"
        }`}
      >
        {studio.studioName} • {studio.studioTagline}
      </footer>

      {/* Lightbox Viewer */}
      {lightboxIndex >= 0 && (
        <Lightbox
          slug={album.slug}
          photos={filteredPhotos}
          index={lightboxIndex}
          allowDownload={album.allow_download}
          isLocked={album.is_locked}
          maxFavorites={album.max_favorites}
          favoriteCount={favoriteCount}
          onClose={() => setLightboxPhotoId(null)}
          onNavigate={(nextIdx) => {
            const target = filteredPhotos[nextIdx];
            if (target) setLightboxPhotoId(target.id);
          }}
          onToggleFavorite={handleToggleFavorite}
          onSaveNote={handleSaveNote}
        />
      )}

      {/* Submit Selection Modal */}
      {submitOpen && (
        <div className="fixed inset-0 z-[90] bg-black/60 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white text-zinc-900 rounded-3xl w-full max-w-lg shadow-2xl overflow-hidden">
            <div className="px-6 py-5 border-b border-stone-200 flex items-center justify-between">
              <div>
                <h2 className="font-display text-2xl font-semibold">
                  Gửi danh sách ảnh đã chọn
                </h2>
                <p className="text-xs text-stone-500 mt-0.5">
                  Bạn đã tim <strong className="text-rose-600">{favoriteCount} ảnh</strong>
                  {notedCount > 0 ? ` (${notedCount} ảnh có ghi chú chỉnh sửa)` : ""}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSubmitOpen(false)}
                className="p-2 rounded-full hover:bg-stone-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSubmitSelection} className="p-6 space-y-4">
              {/* Preview strip of selected photos */}
              <div className="flex gap-1.5 overflow-x-auto pb-1">
                {photos
                  .filter((p) => p.is_favorite === 1)
                  .slice(0, 12)
                  .map((p) => (
                    <div
                      key={p.id}
                      className="w-12 h-12 rounded-lg overflow-hidden shrink-0 border border-stone-200"
                    >
                      <PhotoImage
                        slug={album.slug}
                        photoId={p.id}
                        driveFileId={p.drive_file_id}
                        sourceType={p.source_type}
                        customUrl={p.custom_url}
                        alt={p.name}
                        className="w-full h-full"
                      />
                    </div>
                  ))}
                {favoriteCount > 12 && (
                  <div className="w-12 h-12 rounded-lg bg-stone-100 text-stone-600 text-xs font-semibold flex items-center justify-center shrink-0">
                    +{favoriteCount - 12}
                  </div>
                )}
              </div>

              <div>
                <label className="block text-xs font-medium text-stone-700 mb-1.5">
                  Tên của bạn
                </label>
                <input
                  type="text"
                  value={clientNameDraft}
                  onChange={(e) => setClientNameDraft(e.target.value)}
                  placeholder="Ví dụ: Minh & Trang"
                  className="w-full px-3.5 py-2.5 rounded-xl border border-stone-300 focus:border-zinc-900 focus:outline-none text-sm"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-stone-700 mb-1.5">
                  Lời nhắn chung cho nhiếp ảnh gia (tùy chọn)
                </label>
                <textarea
                  value={clientMsgDraft}
                  onChange={(e) => setClientMsgDraft(e.target.value)}
                  rows={3}
                  placeholder="Ví dụ: Mình thích tone màu sáng trong trẻo, giữ nét tự nhiên nhé!"
                  className="w-full px-3.5 py-2.5 rounded-xl border border-stone-300 focus:border-zinc-900 focus:outline-none text-sm resize-none"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setSubmitOpen(false)}
                  className="px-4 py-2.5 rounded-xl text-sm text-stone-600 hover:bg-stone-100 transition"
                >
                  Xem lại
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="px-5 py-2.5 rounded-xl bg-rose-600 text-white text-sm font-medium hover:bg-rose-500 transition inline-flex items-center gap-2 disabled:opacity-50"
                >
                  <Send className="w-4 h-4" />
                  {submitting ? "Đang gửi..." : `Xác nhận gửi ${favoriteCount} ảnh`}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ZIP Download Progress */}
      <ZipProgressModal
        progress={zipProgress}
        label={zipLabel}
        onCancel={() => zipAbortRef.current?.abort()}
      />
    </div>
  );
}
