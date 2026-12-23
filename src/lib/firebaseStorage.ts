import {
  deleteObject,
  getDownloadURL,
  getStorage,
  ref,
  uploadBytes,
  type FirebaseStorage,
} from 'firebase/storage';
import { getSharedFirebaseApp } from './firebaseAuth.ts';
import { getAudioExtension, validateAudioFile } from './musicApi.ts';
import type { PostPrivacy } from './types.ts';

let cachedStorage: FirebaseStorage | null = null;

function getStorageInstance(): FirebaseStorage | null {
  const app = getSharedFirebaseApp();
  if (!app) return null;
  if (!cachedStorage) {
    cachedStorage = getStorage(app);
  }
  return cachedStorage;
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
    default: {
      const msg = err instanceof Error ? err.message : '';
      if (msg.toLowerCase().includes('cors') || msg.toLowerCase().includes('network')) {
        return 'Unable to reach Firebase Storage. Make sure Storage is enabled and CORS allows this site.';
      }
      return msg || 'Could not upload audio file to persistent storage.';
    }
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
