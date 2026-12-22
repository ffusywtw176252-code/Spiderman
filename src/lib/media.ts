import { getDownloadURL, ref, uploadBytesResumable } from 'firebase/storage';
import { storage } from './firebase.ts';
import { putCachedImageBlob } from './indexedCache.ts';
import { compressImage, validateUploadFile } from './validation.ts';
import { generateId } from './utils.ts';

export interface UploadResult {
  url: string;
  mimeType: string;
  size: number;
  fileName: string;
}

export async function uploadMediaFile(
  file: File,
  folder: 'posts' | 'avatars' | 'covers' | 'messages' | 'voice' | 'files',
  ownerUid: string,
  kind: 'image' | 'audio' | 'file',
  onProgress?: (percent: number) => void,
): Promise<UploadResult> {
  const validationError = validateUploadFile(file, kind);
  if (validationError) {
    throw new Error(validationError);
  }

  let preparedFile = file;
  if (kind === 'image') {
    const maxDim = folder === 'avatars' ? 600 : folder === 'covers' ? 1600 : 1440;
    preparedFile = await compressImage(file, maxDim, 0.82);
  }

  const safeName = preparedFile.name.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 80) || 'upload';
  const objectPath = `${folder}/${ownerUid}/${generateId('f')}_${safeName}`;
  const storageRef = ref(storage, objectPath);

  const url = await new Promise<string>((resolve, reject) => {
    const task = uploadBytesResumable(storageRef, preparedFile, {
      contentType: preparedFile.type || 'application/octet-stream',
      cacheControl: 'public, max-age=604800',
    });

    task.on(
      'state_changed',
      (snap) => {
        if (onProgress && snap.totalBytes > 0) {
          onProgress(Math.round((snap.bytesTransferred / snap.totalBytes) * 100));
        }
      },
      (error) => {
        reject(new Error(`Upload failed: ${error.message}`));
      },
      async () => {
        try {
          const downloadUrl = await getDownloadURL(task.snapshot.ref);
          resolve(downloadUrl);
        } catch (err) {
          reject(err);
        }
      },
    );
  });

  if (kind === 'image') {
    void putCachedImageBlob(url, preparedFile);
  }

  return {
    url,
    mimeType: preparedFile.type || 'application/octet-stream',
    size: preparedFile.size,
    fileName: preparedFile.name || safeName,
  };
}
