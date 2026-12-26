import { Zip, ZipPassThrough } from "fflate";
import type { PhotoItem } from "../types";

export interface ZipProgress {
  completed: number;
  total: number;
  failed: number;
  currentFile: string;
}

function makeUniqueFilename(baseName: string, used: Set<string>): string {
  if (!used.has(baseName.toLowerCase())) {
    used.add(baseName.toLowerCase());
    return baseName;
  }
  const dotIdx = baseName.lastIndexOf(".");
  const stem = dotIdx > 0 ? baseName.slice(0, dotIdx) : baseName;
  const ext = dotIdx > 0 ? baseName.slice(dotIdx) : "";
  let n = 2;
  while (used.has(`${stem} (${n})${ext}`.toLowerCase())) {
    n++;
  }
  const unique = `${stem} (${n})${ext}`;
  used.add(unique.toLowerCase());
  return unique;
}

/**
 * Bundles multiple high-res photos into a single ZIP file in the browser using
 * store-mode (no re-compression) so JPEGs pack instantaneously with low RAM usage.
 */
export async function downloadPhotosAsZip(opts: {
  slug: string;
  photos: PhotoItem[];
  zipFilename: string;
  signal: AbortSignal;
  onProgress: (progress: ZipProgress) => void;
}): Promise<{ succeeded: number; failed: number }> {
  const { slug, photos, zipFilename, signal, onProgress } = opts;
  const chunks: Uint8Array[] = [];
  let succeeded = 0;
  let failed = 0;
  let completed = 0;
  const usedNames = new Set<string>();

  const zip = new Zip((err, data) => {
    if (err) throw err;
    chunks.push(data);
  });

  const concurrency = 3;
  let cursor = 0;

  async function worker() {
    while (cursor < photos.length) {
      if (signal.aborted) {
        throw new DOMException("Download cancelled", "AbortError");
      }
      const idx = cursor++;
      const photo = photos[idx];
      onProgress({
        completed,
        total: photos.length,
        failed,
        currentFile: photo.name,
      });

      try {
        const res = await fetch(`/api/gallery/${encodeURIComponent(slug)}/photos/${photo.id}/download`, {
          credentials: "same-origin",
          signal,
        });
        if (!res.ok) {
          failed++;
          completed++;
          onProgress({ completed, total: photos.length, failed, currentFile: photo.name });
          continue;
        }
        const buf = await res.arrayBuffer();
        const folderPrefix = photo.subfolder ? `${photo.subfolder.replace(/[\\/:*?"<>|]/g, "_")}/` : "";
        const entryName = `${folderPrefix}${makeUniqueFilename(photo.name, usedNames)}`;
        const entry = new ZipPassThrough(entryName);
        zip.add(entry);
        entry.push(new Uint8Array(buf), true);
        succeeded++;
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") {
          throw err;
        }
        failed++;
      }
      completed++;
      onProgress({ completed, total: photos.length, failed, currentFile: photo.name });
    }
  }

  const workers = Array.from({ length: Math.min(concurrency, photos.length) }, () => worker());
  await Promise.all(workers);

  if (signal.aborted) {
    throw new DOMException("Download cancelled", "AbortError");
  }

  zip.end();

  if (succeeded === 0) {
    throw new Error("Không tải được ảnh nào để đóng gói ZIP.");
  }

  const blob = new Blob(chunks as BlobPart[], { type: "application/zip" });
  const objectUrl = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = objectUrl;
  a.download = zipFilename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(objectUrl), 10_000);

  return { succeeded, failed };
}
