export interface StudioInfo {
  studioName: string;
  studioTagline: string;
}

export interface AdminMe extends StudioInfo {
  authenticated: boolean;
  hasGoogleApiKey: boolean;
  googleApiKeySource: "secret" | "db" | "none";
  isDefaultPassword: boolean;
}

export interface AdminSettings extends StudioInfo {
  hasGoogleApiKey: boolean;
  googleApiKeySource: "secret" | "db" | "none";
  googleApiKeyMasked: string;
  isDefaultPassword: boolean;
}

export type AlbumStatus = "open" | "submitted" | "retouching" | "done";

export interface CoverPhotoSummary {
  id: string;
  drive_file_id: string;
  source_type: string;
  custom_url: string | null;
}

export interface PhotoItem {
  id: string;
  drive_file_id: string;
  source_type: "gdrive" | "demo" | string;
  custom_url: string | null;
  name: string;
  subfolder: string;
  mime_type: string;
  size_bytes: number;
  width: number;
  height: number;
  taken_at: string | null;
  sort_order: number;
  is_favorite: number;
  favorited_at: string | null;
  retouch_note: string;
  note_updated_at: string | null;
}

export interface AdminAlbumSummary {
  id: string;
  slug: string;
  title: string;
  client_name: string;
  shoot_date: string;
  description: string;
  drive_folder_id: string;
  drive_folder_url: string;
  include_subfolders: number;
  auto_sync: number;
  cover_photo_id: string | null;
  pin_code: string;
  allow_download: number;
  max_favorites: number | null;
  is_locked: number;
  status: AlbumStatus;
  submitted_at: string | null;
  submitted_by: string;
  client_message: string;
  last_synced_at: string | null;
  created_at: string;
  updated_at: string;
  photo_count: number;
  favorite_count: number;
  note_count: number;
  resolved_cover_id: string | null;
  cover_drive_file_id: string | null;
  cover_source_type: string | null;
  cover_custom_url: string | null;
}

export interface AdminAlbum {
  id: string;
  slug: string;
  title: string;
  client_name: string;
  shoot_date: string;
  description: string;
  drive_folder_id: string;
  drive_folder_url: string;
  include_subfolders: number;
  auto_sync: number;
  cover_photo_id: string | null;
  pin_code: string;
  allow_download: number;
  max_favorites: number | null;
  is_locked: number;
  status: AlbumStatus;
  submitted_at: string | null;
  submitted_by: string;
  client_message: string;
  last_synced_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface SubmissionRecord {
  id: string;
  album_id: string;
  client_name: string;
  client_message: string;
  favorite_count: number;
  photo_names_json: string;
  created_at: string;
}

export interface PublicGalleryLockedResponse {
  requiresPin: true;
  studio: StudioInfo;
  album: {
    slug: string;
    title: string;
    client_name: string;
    shoot_date: string;
    cover_photo: CoverPhotoSummary | null;
  };
}

export interface PublicGalleryOpenResponse {
  requiresPin: false;
  studio: StudioInfo;
  album: {
    slug: string;
    title: string;
    client_name: string;
    shoot_date: string;
    description: string;
    allow_download: boolean;
    max_favorites: number | null;
    is_locked: boolean;
    status: AlbumStatus;
    submitted_at: string | null;
    submitted_by: string;
    client_message: string;
    has_pin: boolean;
    auto_sync: boolean;
    last_synced_at: string | null;
    is_demo?: boolean;
    cover_photo: CoverPhotoSummary | null;
  };
  photos: PhotoItem[];
  subfolders: string[];
  sync?: { added: number; removed: number } | null;
}

export type PublicGalleryResponse = PublicGalleryLockedResponse | PublicGalleryOpenResponse;
