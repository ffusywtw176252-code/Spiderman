import { getCurrentUserIdToken } from './firebaseAuth.ts';
import type {
  MusicConfigStatus,
  MusicProviderId,
  MusicTrackResult,
  PostMusicAttachment,
} from './types.ts';

export const MAX_AUDIO_UPLOAD_BYTES = 10 * 1024 * 1024; // 10 MB

export const ALLOWED_AUDIO_MIME_TYPES = new Set([
  'audio/mpeg',
  'audio/mp3',
  'audio/mp4',
  'audio/x-m4a',
  'audio/aac',
  'audio/ogg',
  'audio/wav',
  'audio/x-wav',
  'audio/wave',
  'audio/webm',
]);

export const ALLOWED_AUDIO_EXTENSIONS = new Set([
  'mp3',
  'm4a',
  'aac',
  'ogg',
  'wav',
  'webm',
]);

export const AUDIO_PLAY_EVENT = 'spiderman:music-play';

export function announceAudioPlay(playerId: string): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent<string>(AUDIO_PLAY_EVENT, { detail: playerId }));
}

export function isSafePlayableMusicUrl(rawUrl: string | null | undefined): boolean {
  if (!rawUrl || typeof rawUrl !== 'string') return false;
  const trimmed = rawUrl.trim();
  if (!trimmed) return false;
  if (trimmed.startsWith('blob:')) return true;
  if (/^\/api\/music\/stream\/(jamendo|audius)\/[a-zA-Z0-9_-]+$/.test(trimmed)) return true;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export function isSafeExternalLink(rawUrl: string | null | undefined): string | null {
  if (!rawUrl || typeof rawUrl !== 'string') return null;
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'https:') return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

export function getAudioExtension(file: File): string {
  const parts = file.name.toLowerCase().split('.');
  const ext = parts.length > 1 ? parts[parts.length - 1] : '';
  if (ALLOWED_AUDIO_EXTENSIONS.has(ext)) return ext;
  switch (file.type.toLowerCase()) {
    case 'audio/mpeg':
    case 'audio/mp3':
      return 'mp3';
    case 'audio/mp4':
    case 'audio/x-m4a':
      return 'm4a';
    case 'audio/aac':
      return 'aac';
    case 'audio/ogg':
      return 'ogg';
    case 'audio/wav':
    case 'audio/x-wav':
    case 'audio/wave':
      return 'wav';
    case 'audio/webm':
      return 'webm';
    default:
      return '';
  }
}

/**
 * Inspects file header magic bytes to reject disguised non-audio files.
 */
async function hasValidAudioMagicBytes(file: File): Promise<boolean> {
  try {
    const buf = new Uint8Array(await file.slice(0, 16).arrayBuffer());
    if (buf.length < 4) return false;
    // ID3 tag (MP3)
    if (buf[0] === 0x49 && buf[1] === 0x44 && buf[2] === 0x33) return true;
    // MPEG audio frame sync (MP3 / ADTS AAC)
    if (buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0) return true;
    // OggS container
    if (buf[0] === 0x4f && buf[1] === 0x67 && buf[2] === 0x67 && buf[3] === 0x53) return true;
    // RIFF WAVE container
    if (
      buf[0] === 0x52 &&
      buf[1] === 0x49 &&
      buf[2] === 0x46 &&
      buf[3] === 0x46 &&
      buf.length >= 12 &&
      buf[8] === 0x57 &&
      buf[9] === 0x41 &&
      buf[10] === 0x56 &&
      buf[11] === 0x45
    ) {
      return true;
    }
    // ISO BMFF / M4A / MP4 (ftyp at offset 4)
    if (buf.length >= 8 && buf[4] === 0x66 && buf[5] === 0x74 && buf[6] === 0x79 && buf[7] === 0x70) {
      return true;
    }
    // WebM / EBML
    if (buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3) return true;
    return false;
  } catch {
    return false;
  }
}

export async function validateAudioFile(file: File): Promise<string | null> {
  if (!file) return 'Please choose an audio file.';
  if (file.size === 0) return 'The selected audio file is empty.';
  if (file.size > MAX_AUDIO_UPLOAD_BYTES) {
    return 'Audio file must be 10 MB or smaller.';
  }
  const ext = getAudioExtension(file);
  const mime = (file.type || '').toLowerCase();
  if (!ext || (mime && !ALLOWED_AUDIO_MIME_TYPES.has(mime) && mime !== 'video/webm')) {
    return 'Supported formats: MP3, M4A, AAC, OGG, WAV, or WebM audio.';
  }
  const magicOk = await hasValidAudioMagicBytes(file);
  if (!magicOk) {
    return 'This file does not appear to be a valid audio file. Please select a genuine MP3, M4A, AAC, OGG, WAV, or WebM audio track.';
  }
  return null;
}

export function trackResultToAttachment(track: MusicTrackResult): PostMusicAttachment {
  return {
    source: track.provider,
    trackId: track.id,
    title: track.title.slice(0, 120),
    artist: track.artist.slice(0, 120),
    album: (track.album || '').slice(0, 120),
    artworkUrl: track.artworkUrl || '',
    streamUrl: track.streamUrl,
    durationSec: Number.isFinite(track.durationSec) ? track.durationSec : 0,
    licenseName: track.licenseName || '',
    licenseUrl: track.licenseUrl || '',
    attributionUrl: track.attributionUrl || '',
    downloadAllowed: Boolean(track.downloadAllowed),
  };
}

export function sanitizeMusicAttachmentForRtdb(
  music: PostMusicAttachment | null | undefined,
): PostMusicAttachment | null {
  if (!music) return null;
  if (!isSafePlayableMusicUrl(music.streamUrl) || music.streamUrl.startsWith('blob:')) {
    return null;
  }
  const clean: PostMusicAttachment = {
    source: music.source,
    trackId: String(music.trackId || '').slice(0, 120),
    title: String(music.title || '').trim().slice(0, 120),
    artist: String(music.artist || '').trim().slice(0, 120),
    streamUrl: music.streamUrl.trim(),
  };
  if (music.album) clean.album = music.album.trim().slice(0, 120);
  const safeArt = isSafeExternalLink(music.artworkUrl);
  if (safeArt) clean.artworkUrl = safeArt;
  if (music.storagePath) clean.storagePath = music.storagePath.slice(0, 300);
  if (music.mimeType) clean.mimeType = music.mimeType.slice(0, 80);
  if (typeof music.durationSec === 'number' && Number.isFinite(music.durationSec) && music.durationSec >= 0) {
    clean.durationSec = Math.min(music.durationSec, 7200);
  }
  if (music.licenseName) clean.licenseName = music.licenseName.trim().slice(0, 120);
  const safeLicense = isSafeExternalLink(music.licenseUrl);
  if (safeLicense) clean.licenseUrl = safeLicense;
  const safeAttribution = isSafeExternalLink(music.attributionUrl);
  if (safeAttribution) clean.attributionUrl = safeAttribution;
  if (typeof music.downloadAllowed === 'boolean') clean.downloadAllowed = music.downloadAllowed;
  if (typeof music.rightsConfirmed === 'boolean') clean.rightsConfirmed = music.rightsConfirmed;
  return clean;
}

export function getProviderDisplayName(provider: MusicProviderId | 'upload' | null | undefined): string {
  switch (provider) {
    case 'jamendo':
      return 'Jamendo';
    case 'audius':
      return 'Audius';
    case 'upload':
      return 'Uploaded Audio';
    default:
      return 'Not Connected';
  }
}

async function authHeaders(): Promise<Record<string, string>> {
  const token = await getCurrentUserIdToken();
  return token ? { Authorization: `Bearer ${token}` } : {};
}

async function parseJsonResponse<T>(resp: Response): Promise<T> {
  const text = await resp.text();
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    throw new Error('Server returned an unexpected response.');
  }
  if (!resp.ok) {
    const errMsg =
      typeof data === 'object' && data !== null && 'error' in data
        ? String((data as { error?: unknown }).error || '')
        : '';
    throw new Error(errMsg || `Request failed (${resp.status}).`);
  }
  return data as T;
}

export async function fetchMusicStatus(): Promise<MusicConfigStatus> {
  const headers = await authHeaders();
  const resp = await fetch('/api/music/status', {
    headers,
    cache: 'no-store',
  });
  return parseJsonResponse<MusicConfigStatus>(resp);
}

export async function fetchAdminMusicConfig(): Promise<MusicConfigStatus> {
  const headers = await authHeaders();
  const resp = await fetch('/api/music/admin/config', {
    headers,
    cache: 'no-store',
  });
  return parseJsonResponse<MusicConfigStatus>(resp);
}

export async function saveAdminMusicConfig(params: {
  provider: MusicProviderId;
  apiKey: string;
}): Promise<MusicConfigStatus & { ok: boolean; sampleTrackCount?: number }> {
  const headers = await authHeaders();
  const resp = await fetch('/api/music/admin/config', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...headers,
    },
    body: JSON.stringify(params),
  });
  return parseJsonResponse(resp);
}

export async function testAdminMusicConnection(params?: {
  provider: MusicProviderId;
  apiKey: string;
}): Promise<{
  ok: boolean;
  provider: MusicProviderId;
  connected: boolean;
  lastTestedAt: number;
  sampleTrackCount: number;
}> {
  const headers = await authHeaders();
  const resp = await fetch('/api/music/admin/test', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...headers,
    },
    body: JSON.stringify(params || {}),
  });
  return parseJsonResponse(resp);
}

export async function removeAdminMusicConfig(): Promise<{
  ok: boolean;
  configured: boolean;
  provider: MusicProviderId | null;
  source?: 'env' | 'admin' | 'none';
  envOverrideActive?: boolean;
  note: string;
}> {
  const headers = await authHeaders();
  const resp = await fetch('/api/music/admin/config', {
    method: 'DELETE',
    headers,
  });
  return parseJsonResponse(resp);
}

export async function browseMusicTracks(): Promise<{
  configured: boolean;
  provider: MusicProviderId | null;
  tracks: MusicTrackResult[];
  error?: string;
}> {
  const headers = await authHeaders();
  const resp = await fetch('/api/music/browse', { headers, cache: 'no-store' });
  const data = (await resp.json().catch(() => null)) as {
    configured?: boolean;
    provider?: MusicProviderId | null;
    tracks?: MusicTrackResult[];
    error?: string;
  } | null;
  if (!data) {
    throw new Error('Unable to reach the music service.');
  }
  return {
    configured: Boolean(data.configured),
    provider: data.provider ?? null,
    tracks: Array.isArray(data.tracks) ? data.tracks : [],
    error: data.error,
  };
}

export async function searchMusicTracks(query: string): Promise<{
  configured: boolean;
  provider: MusicProviderId | null;
  tracks: MusicTrackResult[];
  error?: string;
}> {
  const headers = await authHeaders();
  const resp = await fetch(`/api/music/search?q=${encodeURIComponent(query.trim())}`, {
    headers,
    cache: 'no-store',
  });
  const data = (await resp.json().catch(() => null)) as {
    configured?: boolean;
    provider?: MusicProviderId | null;
    tracks?: MusicTrackResult[];
    error?: string;
  } | null;
  if (!data) {
    throw new Error('Unable to search the music service.');
  }
  return {
    configured: Boolean(data.configured),
    provider: data.provider ?? null,
    tracks: Array.isArray(data.tracks) ? data.tracks : [],
    error: data.error,
  };
}
