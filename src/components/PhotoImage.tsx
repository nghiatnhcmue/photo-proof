import { useEffect, useState } from "react";
import { ImageOff } from "lucide-react";

interface PhotoImageProps {
  slug: string;
  photoId: string;
  driveFileId: string;
  sourceType?: string;
  customUrl?: string | null;
  alt: string;
  size?: "thumb" | "preview";
  dark?: boolean;
  className?: string;
  loading?: "lazy" | "eager";
}

function getPrimarySrc(
  slug: string,
  photoId: string,
  driveFileId: string,
  sourceType: string | undefined,
  customUrl: string | null | undefined,
  size: "thumb" | "preview"
): string {
  if (sourceType === "demo" && customUrl) {
    return customUrl;
  }
  const px = size === "preview" ? 2000 : 800;
  if (driveFileId) {
    return `https://lh3.googleusercontent.com/d/${encodeURIComponent(driveFileId)}=w${px}`;
  }
  return `/api/gallery/${encodeURIComponent(slug)}/photos/${photoId}/image?size=${size}`;
}

export function PhotoImage({
  slug,
  photoId,
  driveFileId,
  sourceType,
  customUrl,
  alt,
  size = "thumb",
  dark = false,
  className = "",
  loading = "lazy",
}: PhotoImageProps) {
  const proxySrc = `/api/gallery/${encodeURIComponent(slug)}/photos/${photoId}/image?size=${size}`;
  const initialSrc = getPrimarySrc(slug, photoId, driveFileId, sourceType, customUrl, size);

  const [src, setSrc] = useState(initialSrc);
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);
  const [usedFallback, setUsedFallback] = useState(initialSrc === proxySrc);

  useEffect(() => {
    const next = getPrimarySrc(slug, photoId, driveFileId, sourceType, customUrl, size);
    setSrc(next);
    setLoaded(false);
    setFailed(false);
    setUsedFallback(next === proxySrc);
  }, [slug, photoId, driveFileId, sourceType, customUrl, size, proxySrc]);

  if (failed) {
    return (
      <div
        className={`flex flex-col items-center justify-center gap-2 text-xs py-12 ${
          dark ? "bg-zinc-900 text-zinc-500" : "bg-stone-100 text-stone-400"
        } ${className}`}
      >
        <ImageOff className="w-5 h-5" />
        <span>Không tải được ảnh</span>
      </div>
    );
  }

  return (
    <div className={`relative overflow-hidden ${!loaded ? (dark ? "skeleton-dark" : "skeleton-light") : ""} ${className}`}>
      <img
        src={src}
        alt={alt}
        loading={loading}
        decoding="async"
        referrerPolicy="no-referrer"
        onLoad={() => setLoaded(true)}
        onError={() => {
          if (!usedFallback) {
            setUsedFallback(true);
            setSrc(proxySrc);
          } else {
            setFailed(true);
          }
        }}
        className={`w-full h-full object-cover transition-opacity duration-500 ${
          loaded ? "opacity-100" : "opacity-0"
        }`}
      />
    </div>
  );
}
