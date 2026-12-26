export class DriveError extends Error {
  status: number;
  constructor(message: string, status = 502) {
    super(message);
    this.name = "DriveError";
    this.status = status;
  }
}

export interface DriveImageItem {
  id: string;
  name: string;
  subfolder: string;
  mimeType: string;
  sizeBytes: number;
  width: number;
  height: number;
  takenAt: string | null;
}

interface DriveFileApi {
  id: string;
  name: string;
  mimeType: string;
  size?: string;
  createdTime?: string;
  imageMediaMetadata?: {
    width?: number;
    height?: number;
    time?: string;
  };
}

interface DriveListResponse {
  nextPageToken?: string;
  files?: DriveFileApi[];
  error?: {
    code?: number;
    message?: string;
    errors?: Array<{ reason?: string; message?: string }>;
  };
}

/**
 * Supports:
 * - https://drive.google.com/drive/folders/<ID>?usp=sharing
 * - https://drive.google.com/drive/u/0/folders/<ID>
 * - https://drive.google.com/drive/mobile/folders/<ID>
 * - https://drive.google.com/open?id=<ID>
 * - https://drive.google.com/folderview?id=<ID>
 * - Raw folder ID (>= 10 url-safe chars)
 */
export function extractDriveFolderId(input: string): string | null {
  const trimmed = input.trim();
  if (!trimmed) return null;

  const folderMatch = trimmed.match(/\/folders\/([a-zA-Z0-9_-]{10,})/);
  if (folderMatch) return folderMatch[1];

  const idParamMatch = trimmed.match(/[?&]id=([a-zA-Z0-9_-]{10,})/);
  if (idParamMatch) return idParamMatch[1];

  if (/^[a-zA-Z0-9_-]{10,120}$/.test(trimmed)) {
    return trimmed;
  }
  return null;
}

function parseDriveApiError(status: number, bodyText: string): DriveError {
  let message = "";
  let reason = "";
  try {
    const parsed = JSON.parse(bodyText) as {
      error?: { message?: string; errors?: Array<{ reason?: string; message?: string }> };
    };
    message = parsed.error?.message || "";
    reason = parsed.error?.errors?.[0]?.reason || "";
  } catch {
    message = bodyText.slice(0, 200);
  }

  if (status === 400 && (reason === "keyInvalid" || /API key not valid/i.test(message))) {
    return new DriveError(
      "Google API Key không hợp lệ. Vui lòng kiểm tra lại key trong trang Cài đặt.",
      400
    );
  }
  if (status === 403) {
    if (/Drive API has not been used|accessNotConfigured/i.test(message + reason)) {
      return new DriveError(
        "Project Google Cloud chưa bật Google Drive API. Hãy bật 'Google Drive API' trong Console rồi thử lại.",
        403
      );
    }
    if (/quota|rateLimit/i.test(message + reason)) {
      return new DriveError(
        "Đã vượt giới hạn lượt gọi Google Drive API tạm thời. Vui lòng chờ 1 phút rồi thử lại.",
        429
      );
    }
    return new DriveError(
      "Không có quyền truy cập thư mục Google Drive. Hãy đảm bảo đã bật chia sẻ 'Bất kỳ ai có đường liên kết (Người xem)'.",
      403
    );
  }
  if (status === 404) {
    return new DriveError(
      "Không tìm thấy thư mục Google Drive. Hãy kiểm tra lại link hoặc quyền chia sẻ công khai.",
      404
    );
  }
  return new DriveError(
    `Lỗi kết nối Google Drive (${status})${message ? `: ${message}` : ""}`,
    status >= 400 && status < 600 ? status : 502
  );
}

export async function fetchDriveFolderMeta(
  folderId: string,
  apiKey: string
): Promise<{ id: string; name: string; mimeType: string }> {
  const url = new URL(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(folderId)}`);
  url.searchParams.set("fields", "id,name,mimeType");
  url.searchParams.set("supportsAllDrives", "true");
  url.searchParams.set("key", apiKey);

  const res = await fetch(url.toString());
  if (!res.ok) {
    const text = await res.text();
    throw parseDriveApiError(res.status, text);
  }
  const data = (await res.json()) as { id: string; name: string; mimeType: string };
  if (data.mimeType !== "application/vnd.google-apps.folder") {
    throw new DriveError(
      "Link bạn dán không phải là thư mục (folder) Google Drive. Vui lòng chọn đúng link thư mục chứa ảnh.",
      400
    );
  }
  return data;
}

async function listImagesInSingleFolder(
  folderId: string,
  apiKey: string,
  subfolderName: string,
  signal?: AbortSignal
): Promise<DriveImageItem[]> {
  const items: DriveImageItem[] = [];
  let pageToken: string | undefined;
  let guard = 0;

  do {
    const url = new URL("https://www.googleapis.com/drive/v3/files");
    url.searchParams.set(
      "q",
      `'${folderId}' in parents and mimeType contains 'image/' and trashed = false`
    );
    url.searchParams.set("pageSize", "1000");
    url.searchParams.set("supportsAllDrives", "true");
    url.searchParams.set("includeItemsFromAllDrives", "true");
    url.searchParams.set(
      "fields",
      "nextPageToken,files(id,name,mimeType,size,createdTime,imageMediaMetadata(width,height,time))"
    );
    url.searchParams.set("key", apiKey);
    if (pageToken) url.searchParams.set("pageToken", pageToken);

    const res = await fetch(url.toString(), signal ? { signal } : undefined);
    if (!res.ok) {
      const text = await res.text();
      throw parseDriveApiError(res.status, text);
    }
    const data = (await res.json()) as DriveListResponse;
    for (const f of data.files ?? []) {
      items.push({
        id: f.id,
        name: f.name,
        subfolder: subfolderName,
        mimeType: f.mimeType || "image/jpeg",
        sizeBytes: f.size ? parseInt(f.size, 10) || 0 : 0,
        width: f.imageMediaMetadata?.width || 0,
        height: f.imageMediaMetadata?.height || 0,
        takenAt: f.imageMediaMetadata?.time || f.createdTime || null,
      });
    }
    pageToken = data.nextPageToken;
    guard++;
  } while (pageToken && guard < 15);

  return items;
}

async function listImmediateSubfolders(
  folderId: string,
  apiKey: string,
  signal?: AbortSignal
): Promise<Array<{ id: string; name: string }>> {
  const url = new URL("https://www.googleapis.com/drive/v3/files");
  url.searchParams.set(
    "q",
    `'${folderId}' in parents and mimeType = 'application/vnd.google-apps.folder' and trashed = false`
  );
  url.searchParams.set("pageSize", "20");
  url.searchParams.set("supportsAllDrives", "true");
  url.searchParams.set("includeItemsFromAllDrives", "true");
  url.searchParams.set("fields", "files(id,name)");
  url.searchParams.set("key", apiKey);

  const res = await fetch(url.toString(), signal ? { signal } : undefined);
  if (!res.ok) {
    const text = await res.text();
    throw parseDriveApiError(res.status, text);
  }
  const data = (await res.json()) as DriveListResponse;
  return (data.files ?? []).map((f) => ({ id: f.id, name: f.name }));
}

export async function fetchDriveFolderImages(
  folderId: string,
  apiKey: string,
  includeSubfolders: boolean,
  signal?: AbortSignal
): Promise<DriveImageItem[]> {
  const all = await listImagesInSingleFolder(folderId, apiKey, "", signal);

  if (includeSubfolders) {
    const subfolders = await listImmediateSubfolders(folderId, apiKey, signal);
    const collator = new Intl.Collator("vi", { numeric: true, sensitivity: "base" });
    subfolders.sort((a, b) => collator.compare(a.name, b.name));
    for (const sf of subfolders) {
      const childImages = await listImagesInSingleFolder(sf.id, apiKey, sf.name, signal);
      all.push(...childImages);
    }
  }

  // Deduplicate in case of overlapping IDs
  const seen = new Set<string>();
  const unique: DriveImageItem[] = [];
  for (const item of all) {
    if (!seen.has(item.id)) {
      seen.add(item.id);
      unique.push(item);
    }
  }

  const collator = new Intl.Collator("vi", { numeric: true, sensitivity: "base" });
  unique.sort((a, b) => {
    const folderCmp = collator.compare(a.subfolder, b.subfolder);
    if (folderCmp !== 0) return folderCmp;
    return collator.compare(a.name, b.name);
  });

  return unique;
}

export function buildContentDisposition(filename: string, asAttachment: boolean): string {
  const type = asAttachment ? "attachment" : "inline";
  const safeAscii = filename.replace(/[^\x20-\x7E]/g, "_").replace(/["\\]/g, "_");
  const encoded = encodeURIComponent(filename).replace(/['()]/g, escape).replace(/\*/g, "%2A");
  return `${type}; filename="${safeAscii}"; filename*=UTF-8''${encoded}`;
}

export async function streamDriveImage(
  fileId: string,
  apiKey: string | null,
  size: "thumb" | "preview" | "original",
  filename: string,
  mimeType: string,
  asAttachment: boolean
): Promise<Response> {
  const candidates: string[] = [];

  if (size === "original") {
    if (apiKey) {
      candidates.push(
        `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(
          fileId
        )}?alt=media&supportsAllDrives=true&key=${encodeURIComponent(apiKey)}`
      );
    }
    candidates.push(
      `https://drive.usercontent.google.com/download?id=${encodeURIComponent(
        fileId
      )}&export=download&confirm=t`
    );
  } else {
    const px = size === "thumb" ? 800 : 2000;
    candidates.push(`https://lh3.googleusercontent.com/d/${encodeURIComponent(fileId)}=w${px}`);
    candidates.push(
      `https://drive.google.com/thumbnail?id=${encodeURIComponent(fileId)}&sz=w${px}`
    );
    if (apiKey) {
      candidates.push(
        `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(
          fileId
        )}?alt=media&supportsAllDrives=true&key=${encodeURIComponent(apiKey)}`
      );
    }
  }

  let lastStatus = 502;
  for (const url of candidates) {
    try {
      const upstream = await fetch(url, {
        redirect: "follow",
        headers: {
          "User-Agent": "LumiProof-Gallery/1.0",
        },
      });
      if (!upstream.ok || !upstream.body) {
        lastStatus = upstream.status;
        continue;
      }
      const upstreamType = upstream.headers.get("Content-Type") || mimeType || "image/jpeg";
      // Avoid serving Google Drive HTML warning/login page as an image
      if (upstreamType.includes("text/html")) {
        lastStatus = 403;
        continue;
      }
      const headers = new Headers();
      headers.set("Content-Type", upstreamType);
      const len = upstream.headers.get("Content-Length");
      if (len) headers.set("Content-Length", len);
      headers.set("Content-Disposition", buildContentDisposition(filename, asAttachment));
      headers.set(
        "Cache-Control",
        size === "original" ? "private, max-age=3600" : "public, max-age=86400"
      );
      return new Response(upstream.body, {
        status: 200,
        headers,
      });
    } catch {
      lastStatus = 502;
    }
  }

  return Response.json(
    {
      error: "Không thể tải ảnh từ Google Drive. Hãy kiểm tra quyền chia sẻ công khai của file.",
    },
    { status: lastStatus === 404 ? 404 : 502 }
  );
}
