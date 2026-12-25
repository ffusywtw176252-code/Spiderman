import {
  deleteObject,
  getDownloadURL,
  getStorage,
  ref,
  uploadBytes,
  uploadBytesResumable,
  type FirebaseStorage,
  type UploadTask,
} from 'firebase/storage';
import { getSharedFirebaseApp } from './firebaseAuth.ts';
import { firebaseConfig } from './firebaseConfig.ts';
import { getAudioExtension, validateAudioFile } from './musicApi.ts';
import type { PostPrivacy } from './types.ts';

export const MAX_USER_MUSIC_BYTES = 25 * 1024 * 1024; // 25 MB

const USER_MUSIC_EXTENSIONS = new Set(['mp3', 'wav', 'm4a', 'aac', 'ogg', 'flac', 'webm']);

const USER_MUSIC_MIME_BY_EXT: Record<string, string> = {
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  m4a: 'audio/mp4',
  aac: 'audio/aac',
  ogg: 'audio/ogg',
  flac: 'audio/flac',
  webm: 'audio/webm',
};

let cachedStorage: FirebaseStorage | null = null;

export function isFirebaseStorageConfigured(): boolean {
  return Boolean(firebaseConfig.storageBucket && getSharedFirebaseApp());
}

function getStorageInstance(): FirebaseStorage | null {
  const app = getSharedFirebaseApp();
  if (!app || !firebaseConfig.storageBucket) return null;
  if (!cachedStorage) {
    cachedStorage = getStorage(app);
  }
  return cachedStorage;
}

export function isStorageSetupError(err: unknown): boolean {
  const msg = (err instanceof Error ? err.message : String(err || '')).toLowerCase();
  return (
    msg.includes('enable firebase storage') ||
    msg.includes('storage bucket is not set up') ||
    msg.includes('storage is not configured') ||
    msg.includes('storage.rules') ||
    msg.includes('storage/bucket-not-found') ||
    msg.includes('storage/unauthorized') ||
    msg.includes('cors')
  );
}

export function formatStorageError(err: unknown): string {
  const code =
    typeof err === 'object' && err !== null && 'code' in err
      ? String((err as { code?: unknown }).code || '')
      : '';

  switch (code) {
    case 'storage/unauthorized':
      return 'Firebase Storage denied this upload. Enable Firebase Storage and publish storage.rules in Firebase Console.';
    case 'storage/bucket-not-found':
      return 'Firebase Storage bucket is not set up yet. Enable Storage in Firebase Console before uploading audio.';
    case 'storage/quota-exceeded':
      return 'Firebase Storage quota has been exceeded.';
    case 'storage/canceled':
      return 'Audio upload was canceled.';
    case 'storage/unauthenticated':
      return 'Please sign in before uploading an audio file.';
    case 'storage/retry-limit-exceeded':
      return 'Audio upload timed out. Check your connection and try again.';
    case 'storage/unknown':
      return 'Firebase Storage rejected or could not process this upload. Confirm Storage is enabled and storage.rules are published in Firebase Console.';
    default: {
      const msg = err instanceof Error ? err.message : '';
      if (msg.toLowerCase().includes('cors') || msg.toLowerCase().includes('network')) {
        return 'Unable to reach Firebase Storage. Make sure Storage is enabled and CORS allows this site.';
      }
      return msg || 'Could not upload audio file to persistent storage.';
    }
  }
}

export function getUserMusicExtension(file: File): string {
  const parts = file.name.toLowerCase().split('.');
  const ext = parts.length > 1 ? parts[parts.length - 1] : '';
  if (USER_MUSIC_EXTENSIONS.has(ext)) return ext;
  switch ((file.type || '').toLowerCase()) {
    case 'audio/mpeg':
    case 'audio/mp3':
      return 'mp3';
    case 'audio/wav':
    case 'audio/x-wav':
    case 'audio/wave':
      return 'wav';
    case 'audio/mp4':
    case 'audio/x-m4a':
    case 'audio/m4a':
      return 'm4a';
    case 'audio/aac':
    case 'audio/x-aac':
      return 'aac';
    case 'audio/ogg':
    case 'audio/opus':
      return 'ogg';
    case 'audio/flac':
    case 'audio/x-flac':
      return 'flac';
    case 'audio/webm':
    case 'video/webm':
      return 'webm';
    default:
      return '';
  }
}

async function hasValidUserMusicMagicBytes(file: File): Promise<boolean> {
  try {
    const buf = new Uint8Array(await file.slice(0, 16).arrayBuffer());
    if (buf.length < 4) return false;
    // ID3 tag (MP3)
    if (buf[0] === 0x49 && buf[1] === 0x44 && buf[2] === 0x33) return true;
    // MPEG audio frame sync (MP3 / ADTS AAC)
    if (buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0) return true;
    // OggS container
    if (buf[0] === 0x4f && buf[1] === 0x67 && buf[2] === 0x67 && buf[3] === 0x53) return true;
    // FLAC header ("fLaC")
    if (buf[0] === 0x66 && buf[1] === 0x4c && buf[2] === 0x61 && buf[3] === 0x43) return true;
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

export async function validateUserMusicFile(file: File): Promise<string | null> {
  if (!file) return 'Please choose an audio file.';
  if (file.size === 0) return 'The selected audio file is empty.';
  if (file.size > MAX_USER_MUSIC_BYTES) {
    return 'Audio file must be 25 MB or smaller.';
  }
  const ext = getUserMusicExtension(file);
  const mime = (file.type || '').toLowerCase();
  const isAudioMime = !mime || mime.startsWith('audio/') || mime === 'video/webm';
  if (!ext || !isAudioMime) {
    return 'Supported formats: MP3, WAV, M4A, AAC, OGG, FLAC, or WebM audio.';
  }
  const magicOk = await hasValidUserMusicMagicBytes(file);
  if (!magicOk) {
    return 'This file does not appear to be a valid audio file. Please select a genuine MP3, WAV, M4A, AAC, OGG, FLAC, or WebM track.';
  }
  return null;
}

export function extractAudioDurationSec(file: File): Promise<number> {
  return new Promise((resolve) => {
    if (typeof document === 'undefined' || typeof URL === 'undefined') {
      resolve(0);
      return;
    }
    const objectUrl = URL.createObjectURL(file);
    const audio = document.createElement('audio');
    audio.preload = 'metadata';
    let settled = false;
    const finish = (seconds: number) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      audio.src = '';
      URL.revokeObjectURL(objectUrl);
      resolve(Number.isFinite(seconds) && seconds > 0 ? Math.min(seconds, 14400) : 0);
    };
    const timer = window.setTimeout(() => finish(0), 4000);
    audio.onloadedmetadata = () => finish(audio.duration);
    audio.onerror = () => finish(0);
    audio.src = objectUrl;
  });
}

export interface UserMusicUploadHandle {
  task: UploadTask;
  promise: Promise<{
    downloadUrl: string;
    storagePath: string;
    mimeType: string;
    size: number;
  }>;
  cancel: () => void;
}

export function startUserMusicUpload(params: {
  file: File;
  uid: string;
  trackId: string;
  onProgress?: (progress: { percent: number; bytesTransferred: number; totalBytes: number }) => void;
}): UserMusicUploadHandle {
  const storage = getStorageInstance();
  if (!storage) {
    throw new Error(
      'Firebase Storage is not configured. Enable Storage in Firebase Console and verify storageBucket.',
    );
  }
  const ext = getUserMusicExtension(params.file) || 'mp3';
  const safeUid = params.uid.replace(/[^a-zA-Z0-9_-]/g, '');
  const safeTrackId = params.trackId.replace(/[^a-zA-Z0-9_-]/g, '');
  if (!safeUid || !safeTrackId) {
    throw new Error('Invalid upload destination.');
  }
  const storagePath = `userMusic/${safeUid}/${safeTrackId}.${ext}`;
  const storageRef = ref(storage, storagePath);

  const rawMime = (params.file.type || '').toLowerCase();
  const mimeType =
    rawMime.startsWith('audio/') || rawMime === 'video/webm'
      ? rawMime
      : USER_MUSIC_MIME_BY_EXT[ext] || 'audio/mpeg';

  const task = uploadBytesResumable(storageRef, params.file, {
    contentType: mimeType,
    customMetadata: {
      ownerUid: safeUid,
      trackId: safeTrackId,
    },
  });

  const promise = new Promise<{
    downloadUrl: string;
    storagePath: string;
    mimeType: string;
    size: number;
  }>((resolve, reject) => {
    task.on(
      'state_changed',
      (snapshot) => {
        const total = snapshot.totalBytes || params.file.size || 1;
        const percent = Math.min(100, Math.round((snapshot.bytesTransferred / total) * 100));
        params.onProgress?.({
          percent,
          bytesTransferred: snapshot.bytesTransferred,
          totalBytes: total,
        });
      },
      (error) => {
        const wrapped = new Error(formatStorageError(error)) as Error & { code?: string };
        if (error && typeof error === 'object' && 'code' in error) {
          wrapped.code = String((error as { code?: unknown }).code || '');
        }
        reject(wrapped);
      },
      () => {
        getDownloadURL(task.snapshot.ref)
          .then((downloadUrl) => {
            resolve({
              downloadUrl,
              storagePath,
              mimeType,
              size: params.file.size,
            });
          })
          .catch((error) => {
            reject(new Error(formatStorageError(error)));
          });
      },
    );
  });

  return {
    task,
    promise,
    cancel: () => {
      task.cancel();
    },
  };
}

export async function deleteUserMusicFile(
  storagePath: string | null | undefined,
  ownerUid?: string,
): Promise<void> {
  if (!storagePath) return;
  const requiredPrefix = ownerUid ? `userMusic/${ownerUid}/` : 'userMusic/';
  if (!storagePath.startsWith(requiredPrefix)) return;
  const storage = getStorageInstance();
  if (!storage) return;
  try {
    await deleteObject(ref(storage, storagePath));
  } catch (err) {
    const code =
      typeof err === 'object' && err !== null && 'code' in err
        ? String((err as { code?: unknown }).code || '')
        : '';
    // Ignore already-removed files; let unexpected auth/network errors pass through silently
    if (code === 'storage/object-not-found') return;
  }
}

export async function uploadPostAudioFile(params: {
  file: File;
  authorUid: string;
  postId: string;
  privacy: PostPrivacy;
}): Promise<{ storagePath: string; downloadUrl: string; mimeType: string }> {
  const validationError = await validateAudioFile(params.file);
  if (validationError) {
    throw new Error(validationError);
  }
  const storage = getStorageInstance();
  if (!storage) {
    throw new Error('Firebase Storage is not configured.');
  }

  const ext = getAudioExtension(params.file) || 'mp3';
  const safeUid = params.authorUid.replace(/[^a-zA-Z0-9_-]/g, '');
  const safePostId = params.postId.replace(/[^a-zA-Z0-9_-]/g, '');
  const audioId = `audio_${Date.now().toString(36)}`;
  const storagePath = `postAudio/${params.privacy}/${safeUid}/${safePostId}/${audioId}.${ext}`;
  const storageRef = ref(storage, storagePath);

  const mimeType = params.file.type || (ext === 'mp3' ? 'audio/mpeg' : `audio/${ext}`);

  try {
    await uploadBytes(storageRef, params.file, {
      contentType: mimeType,
      customMetadata: {
        authorUid: safeUid,
        postId: safePostId,
        privacy: params.privacy,
      },
    });
    const downloadUrl = await getDownloadURL(storageRef);
    return { storagePath, downloadUrl, mimeType };
  } catch (err) {
    throw new Error(formatStorageError(err));
  }
}

export async function deletePostAudioFile(storagePath: string | null | undefined): Promise<void> {
  if (!storagePath || !storagePath.startsWith('postAudio/')) return;
  const storage = getStorageInstance();
  if (!storage) return;
  try {
    await deleteObject(ref(storage, storagePath));
  } catch {
    // Best-effort cleanup; ignore already-deleted files
  }
}
