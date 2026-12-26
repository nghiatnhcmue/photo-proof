import { Loader2, X, FileArchive } from "lucide-react";
import type { ZipProgress } from "../lib/zipDownload";

interface ZipProgressModalProps {
  progress: ZipProgress | null;
  label: string;
  onCancel: () => void;
}

export function ZipProgressModal({ progress, label, onCancel }: ZipProgressModalProps) {
  if (!progress) return null;
  const pct = progress.total > 0 ? Math.round((progress.completed / progress.total) * 100) : 0;

  return (
    <div className="fixed bottom-5 left-5 z-[95] w-[calc(100vw-2.5rem)] max-w-sm rounded-2xl bg-zinc-950/95 text-white border border-zinc-800 shadow-2xl p-4 backdrop-blur-md">
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-9 h-9 rounded-xl bg-white/10 flex items-center justify-center shrink-0">
            <FileArchive className="w-4 h-4 text-amber-300" />
          </div>
          <div className="min-w-0">
            <p className="text-sm font-medium truncate">{label}</p>
            <p className="text-xs text-zinc-400 truncate flex items-center gap-1.5">
              <Loader2 className="w-3 h-3 animate-spin shrink-0" />
              Đang nén: {progress.currentFile}
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={onCancel}
          className="text-xs text-zinc-400 hover:text-white px-2 py-1 rounded-lg hover:bg-white/10 transition flex items-center gap-1 shrink-0"
        >
          <X className="w-3.5 h-3.5" />
          Hủy
        </button>
      </div>
      <div className="mt-3">
        <div className="h-1.5 w-full rounded-full bg-zinc-800 overflow-hidden">
          <div
            className="h-full bg-amber-400 transition-all duration-200 rounded-full"
            style={{ width: `${pct}%` }}
          />
        </div>
        <div className="mt-1.5 flex items-center justify-between text-[11px] text-zinc-400">
          <span>
            {progress.completed} / {progress.total} ảnh
            {progress.failed > 0 ? ` (${progress.failed} lỗi)` : ""}
          </span>
          <span className="font-medium text-white">{pct}%</span>
        </div>
      </div>
    </div>
  );
}
