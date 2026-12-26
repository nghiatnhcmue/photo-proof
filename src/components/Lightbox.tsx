import { useEffect, useRef, useState } from "react";
import {
  ChevronLeft,
  ChevronRight,
  Download,
  Heart,
  MessageSquare,
  Save,
  X,
  ZoomIn,
  ZoomOut,
  Check,
  Lock,
} from "lucide-react";
import type { PhotoItem } from "../types";
import { formatFileSize } from "../lib/api";

const NOTE_PRESETS = [
  "Làm mịn da",
  "Bóp dáng nhẹ",
  "Chỉnh sáng hơn",
  "Xóa vật thừa",
  "Màu trong trẻo",
];

interface LightboxProps {
  slug: string;
  photos: PhotoItem[];
  index: number;
  allowDownload: boolean;
  isLocked: boolean;
  maxFavorites: number | null;
  favoriteCount: number;
  onClose: () => void;
  onNavigate: (nextIndex: number) => void;
  onToggleFavorite: (photo: PhotoItem) => void;
  onSaveNote: (photoId: string, note: string) => Promise<void>;
}

export function Lightbox({
  slug,
  photos,
  index,
  allowDownload,
  isLocked,
  maxFavorites,
  favoriteCount,
  onClose,
  onNavigate,
  onToggleFavorite,
  onSaveNote,
}: LightboxProps) {
  const photo = photos[index];
  const [noteOpen, setNoteOpen] = useState(true);
  const [noteDraft, setNoteDraft] = useState(photo?.retouch_note || "");
  const [savingNote, setSavingNote] = useState(false);
  const [savedJustNow, setSavedJustNow] = useState(false);
  const [zoomed, setZoomed] = useState(false);
  const [imgSrc, setImgSrc] = useState("");
  const [usedFallback, setUsedFallback] = useState(false);
  const touchStartX = useRef<number | null>(null);

  useEffect(() => {
    if (!photo) return;
    setNoteDraft(photo.retouch_note || "");
    setSavedJustNow(false);
    setZoomed(false);
    const primary =
      photo.source_type === "demo" && photo.custom_url
        ? photo.custom_url
        : `https://lh3.googleusercontent.com/d/${encodeURIComponent(photo.drive_file_id)}=w2000`;
    setImgSrc(primary);
    setUsedFallback(false);
  }, [photo?.id]);

  // Keyboard shortcuts
  useEffect(() => {
    function handleKey(e: KeyboardEvent) {
      const target = e.target as HTMLElement | null;
      const typing =
        target && (target.tagName === "TEXTAREA" || target.tagName === "INPUT");
      if (e.key === "Escape") {
        onClose();
        return;
      }
      if (typing) return;
      if (e.key === "ArrowLeft") {
        if (index > 0) onNavigate(index - 1);
      } else if (e.key === "ArrowRight") {
        if (index < photos.length - 1) onNavigate(index + 1);
      } else if (e.key.toLowerCase() === "h" && photo && !isLocked) {
        onToggleFavorite(photo);
      }
    }
    window.addEventListener("keydown", handleKey);
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", handleKey);
      document.body.style.overflow = "";
    };
  }, [index, photos.length, photo, isLocked, onClose, onNavigate, onToggleFavorite]);

  if (!photo) return null;

  const isFav = Boolean(photo.is_favorite);
  const noteDirty = noteDraft.trim() !== (photo.retouch_note || "").trim();

  async function handleSaveNote() {
    if (isLocked || savingNote) return;
    setSavingNote(true);
    try {
      await onSaveNote(photo.id, noteDraft.trim());
      setSavedJustNow(true);
      window.setTimeout(() => setSavedJustNow(false), 1800);
    } finally {
      setSavingNote(false);
    }
  }

  function appendPreset(preset: string) {
    if (isLocked) return;
    setNoteDraft((prev) => {
      const trimmed = prev.trim();
      if (!trimmed) return preset;
      if (trimmed.toLowerCase().includes(preset.toLowerCase())) return trimmed;
      return `${trimmed}, ${preset.toLowerCase()}`;
    });
  }

  const downloadUrl = `/api/gallery/${encodeURIComponent(slug)}/photos/${photo.id}/download`;

  return (
    <div className="fixed inset-0 z-[80] bg-zinc-950/97 text-white flex flex-col">
      {/* Top Bar */}
      <div className="flex items-center justify-between gap-3 px-4 py-3 border-b border-white/10 shrink-0">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span className="text-sm font-medium truncate">{photo.name}</span>
            {photo.subfolder && (
              <span className="hidden sm:inline-block text-[11px] px-2 py-0.5 rounded-full bg-white/10 text-zinc-300">
                {photo.subfolder}
              </span>
            )}
          </div>
          <p className="text-[11px] text-zinc-400">
            Ảnh {index + 1} / {photos.length}
            {photo.width && photo.height ? ` • ${photo.width}×${photo.height}` : ""}
            {photo.size_bytes ? ` • ${formatFileSize(photo.size_bytes)}` : ""}
            {maxFavorites ? ` • Đã tim ${favoriteCount}/${maxFavorites}` : ""}
          </p>
        </div>

        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
          <button
            type="button"
            disabled={isLocked}
            onClick={() => onToggleFavorite(photo)}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium transition ${
              isFav
                ? "bg-rose-600 text-white hover:bg-rose-500"
                : "bg-white/10 text-white hover:bg-white/20"
            } ${isLocked ? "opacity-60 cursor-not-allowed" : ""}`}
            title={isLocked ? "Album đã khóa" : "Thả tim (phím H)"}
          >
            <Heart className={`w-3.5 h-3.5 ${isFav ? "fill-white" : ""}`} />
            <span className="hidden sm:inline">{isFav ? "Đã tim" : "Thả tim"}</span>
          </button>

          <button
            type="button"
            onClick={() => setNoteOpen((v) => !v)}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium transition ${
              noteOpen || photo.retouch_note
                ? "bg-amber-400/20 text-amber-200 border border-amber-400/40"
                : "bg-white/10 text-white hover:bg-white/20"
            }`}
          >
            <MessageSquare className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Ghi chú</span>
          </button>

          {allowDownload && (
            <a
              href={downloadUrl}
              download={photo.name}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium bg-white/10 text-white hover:bg-white/20 transition"
              title="Tải ảnh gốc"
            >
              <Download className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Tải gốc</span>
            </a>
          )}

          <button
            type="button"
            onClick={() => setZoomed((z) => !z)}
            className="p-2 rounded-full bg-white/10 hover:bg-white/20 transition hidden sm:inline-flex"
            title={zoomed ? "Thu nhỏ" : "Phóng to"}
          >
            {zoomed ? <ZoomOut className="w-4 h-4" /> : <ZoomIn className="w-4 h-4" />}
          </button>

          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-full bg-white/10 hover:bg-white/20 transition"
            aria-label="Đóng xem ảnh"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Main content area */}
      <div className="flex-1 min-h-0 flex flex-col lg:flex-row">
        {/* Image Stage */}
        <div
          className="flex-1 min-h-0 relative flex items-center justify-center overflow-auto p-3 sm:p-6 select-none"
          onTouchStart={(e) => {
            touchStartX.current = e.touches[0].clientX;
          }}
          onTouchEnd={(e) => {
            if (touchStartX.current === null) return;
            const dx = e.changedTouches[0].clientX - touchStartX.current;
            touchStartX.current = null;
            if (dx > 60 && index > 0) onNavigate(index - 1);
            if (dx < -60 && index < photos.length - 1) onNavigate(index + 1);
          }}
        >
          {index > 0 && (
            <button
              type="button"
              onClick={() => onNavigate(index - 1)}
              className="absolute left-3 sm:left-5 top-1/2 -translate-y-1/2 z-10 w-10 h-10 sm:w-11 sm:h-11 rounded-full bg-black/55 hover:bg-black/80 border border-white/15 flex items-center justify-center transition"
              aria-label="Ảnh trước"
            >
              <ChevronLeft className="w-5 h-5" />
            </button>
          )}

          <img
            src={imgSrc}
            alt={photo.name}
            referrerPolicy="no-referrer"
            onClick={() => setZoomed((z) => !z)}
            onError={() => {
              if (!usedFallback) {
                setUsedFallback(true);
                setImgSrc(
                  `/api/gallery/${encodeURIComponent(slug)}/photos/${photo.id}/image?size=preview`
                );
              }
            }}
            className={`rounded-md transition-transform duration-200 ${
              zoomed
                ? "max-w-none max-h-none w-[160%] sm:w-[135%] cursor-zoom-out"
                : "max-w-full max-h-full object-contain cursor-zoom-in"
            }`}
          />

          {index < photos.length - 1 && (
            <button
              type="button"
              onClick={() => onNavigate(index + 1)}
              className="absolute right-3 sm:right-5 top-1/2 -translate-y-1/2 z-10 w-10 h-10 sm:w-11 sm:h-11 rounded-full bg-black/55 hover:bg-black/80 border border-white/15 flex items-center justify-center transition"
              aria-label="Ảnh tiếp theo"
            >
              <ChevronRight className="w-5 h-5" />
            </button>
          )}
        </div>

        {/* Retouch Note Drawer */}
        {noteOpen && (
          <aside className="lg:w-80 xl:w-96 shrink-0 border-t lg:border-t-0 lg:border-l border-white/10 bg-zinc-900/90 p-4 sm:p-5 flex flex-col gap-4 max-h-[42vh] lg:max-h-none overflow-y-auto">
            <div>
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-white flex items-center gap-2">
                  <MessageSquare className="w-4 h-4 text-amber-300" />
                  Ghi chú chỉnh sửa
                </h3>
                {isLocked && (
                  <span className="inline-flex items-center gap-1 text-[11px] text-amber-300">
                    <Lock className="w-3 h-3" /> Đã khóa
                  </span>
                )}
              </div>
              <p className="text-xs text-zinc-400 mt-1 leading-relaxed">
                Viết yêu cầu riêng cho nhiếp ảnh gia biết bạn muốn chỉnh sửa gì ở ảnh{" "}
                <span className="text-zinc-200 font-medium">{photo.name}</span>.
              </p>
            </div>

            {!isLocked && (
              <div className="flex flex-wrap gap-1.5">
                {NOTE_PRESETS.map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => appendPreset(preset)}
                    className="text-[11px] px-2.5 py-1 rounded-full bg-white/8 hover:bg-amber-400/20 hover:text-amber-200 border border-white/10 text-zinc-300 transition"
                  >
                    + {preset}
                  </button>
                ))}
              </div>
            )}

            <textarea
              value={noteDraft}
              disabled={isLocked}
              onChange={(e) => setNoteDraft(e.target.value)}
              rows={4}
              placeholder={
                isLocked
                  ? "Album đã khóa, không thể sửa ghi chú."
                  : "Ví dụ: Làm mịn da nhẹ, chỉnh sáng mặt, xóa người đứng phía sau..."
              }
              className="w-full rounded-xl bg-zinc-950/80 border border-white/15 focus:border-amber-400 focus:outline-none p-3 text-sm text-white placeholder:text-zinc-500 resize-none disabled:opacity-60"
            />

            {!isLocked && (
              <button
                type="button"
                onClick={handleSaveNote}
                disabled={savingNote || (!noteDirty && !savedJustNow)}
                className={`w-full py-2.5 px-4 rounded-xl text-sm font-medium inline-flex items-center justify-center gap-2 transition ${
                  savedJustNow
                    ? "bg-emerald-600 text-white"
                    : noteDirty
                    ? "bg-amber-400 text-zinc-950 hover:bg-amber-300"
                    : "bg-white/10 text-zinc-400 cursor-default"
                }`}
              >
                {savedJustNow ? (
                  <>
                    <Check className="w-4 h-4" /> Đã lưu ghi chú
                  </>
                ) : (
                  <>
                    <Save className="w-4 h-4" /> {savingNote ? "Đang lưu..." : "Lưu ghi chú"}
                  </>
                )}
              </button>
            )}

            <div className="mt-auto pt-3 border-t border-white/10 text-[11px] text-zinc-500 hidden lg:block">
              Phím tắt: <kbd className="px-1.5 py-0.5 rounded bg-white/10 text-zinc-300">←</kbd>{" "}
              <kbd className="px-1.5 py-0.5 rounded bg-white/10 text-zinc-300">→</kbd> chuyển ảnh •{" "}
              <kbd className="px-1.5 py-0.5 rounded bg-white/10 text-zinc-300">H</kbd> thả tim •{" "}
              <kbd className="px-1.5 py-0.5 rounded bg-white/10 text-zinc-300">Esc</kbd> đóng
            </div>
          </aside>
        )}
      </div>
    </div>
  );
}
