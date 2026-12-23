/**
 * Client-side AES-GCM (256-bit) encryption & chunking helpers for small
 * photo and voice payloads relayed through Firebase Realtime Database.
 * Uses only the standard browser Web Crypto API (no external dependencies).
 */

export const MAX_RTDB_PHOTO_BYTES = 1.2 * 1024 * 1024; // 1.2 MB raw after compression
export const MAX_RTDB_VOICE_BYTES = 1.5 * 1024 * 1024; // 1.5 MB raw compressed audio
export const CHUNK_BASE64_LEN = 200_000; // ~200 KB per RTDB node (under 256 KB rule cap)

export interface EncryptedChunkedPayload {
  keyBase64: string;
  ivBase64: string;
  chunks: string[];
  originalSize: number;
  mimeType: string;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) {
    const slice = bytes.subarray(i, Math.min(i + step, bytes.length));
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

export async function encryptAndChunkBlob(blob: Blob): Promise<EncryptedChunkedPayload> {
  if (typeof crypto === 'undefined' || !crypto.subtle) {
    throw new Error('Secure media transfer is not supported in this browser.');
  }

  const rawBuffer = await blob.arrayBuffer();
  const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, [
    'encrypt',
    'decrypt',
  ]);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encrypted = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, rawBuffer);
  const exportedKey = new Uint8Array(await crypto.subtle.exportKey('raw', key));
  const cipherB64 = bytesToBase64(new Uint8Array(encrypted));

  const chunks: string[] = [];
  for (let i = 0; i < cipherB64.length; i += CHUNK_BASE64_LEN) {
    chunks.push(cipherB64.slice(i, i + CHUNK_BASE64_LEN));
  }

  return {
    keyBase64: bytesToBase64(exportedKey),
    ivBase64: bytesToBase64(iv),
    chunks,
    originalSize: blob.size,
    mimeType: blob.type || 'application/octet-stream',
  };
}

export async function decryptChunkedBlob(params: {
  chunks: string[];
  keyBase64: string;
  ivBase64: string;
  mimeType: string;
}): Promise<Blob> {
  if (typeof crypto === 'undefined' || !crypto.subtle) {
    throw new Error('Secure media transfer is not supported in this browser.');
  }

  const combinedB64 = params.chunks.join('');
  if (!combinedB64) {
    throw new Error('Media payload is incomplete.');
  }

  const keyBytes = base64ToBytes(params.keyBase64);
  const ivBytes = base64ToBytes(params.ivBase64);
  const cipherBytes = base64ToBytes(combinedB64);

  const key = await crypto.subtle.importKey(
    'raw',
    toArrayBuffer(keyBytes),
    { name: 'AES-GCM' },
    false,
    ['decrypt'],
  );
  const decrypted = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: toArrayBuffer(ivBytes) },
    key,
    toArrayBuffer(cipherBytes),
  );
  return new Blob([decrypted], { type: params.mimeType || 'application/octet-stream' });
}

export async function blobToBase64Chunks(blob: Blob): Promise<{
  chunks: string[];
  originalSize: number;
  mimeType: string;
}> {
  if (!blob || blob.size === 0) {
    throw new Error('Selected photo is empty.');
  }
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const b64 = bytesToBase64(bytes);
  const chunks: string[] = [];
  for (let i = 0; i < b64.length; i += CHUNK_BASE64_LEN) {
    chunks.push(b64.slice(i, i + CHUNK_BASE64_LEN));
  }
  return {
    chunks,
    originalSize: blob.size,
    mimeType: blob.type || 'image/webp',
  };
}

export function base64ChunksToBlob(chunks: string[], mimeType: string): Blob {
  const combined = chunks.join('');
  if (!combined) {
    throw new Error('Photo data is incomplete.');
  }
  const bytes = base64ToBytes(combined);
  return new Blob([toArrayBuffer(bytes)], { type: mimeType || 'image/webp' });
}

/**
 * Progressively compresses a photo until it fits inside the RTDB offline relay limit.
 */
export async function compressPhotoForRelay(file: File): Promise<Blob> {
  if (file.type === 'image/gif') {
    if (file.size <= MAX_RTDB_PHOTO_BYTES) return file;
    throw new Error(
      'This GIF is too large to send for offline delivery (limit: 1.2 MB). Please choose a smaller image.',
    );
  }

  const presets: Array<{ maxDim: number; quality: number; type: 'image/webp' | 'image/jpeg' }> = [
    { maxDim: 1280, quality: 0.78, type: 'image/webp' },
    { maxDim: 1024, quality: 0.7, type: 'image/webp' },
    { maxDim: 800, quality: 0.62, type: 'image/jpeg' },
    { maxDim: 640, quality: 0.55, type: 'image/jpeg' },
  ];

  let bestBlob: Blob = file;
  if (file.size <= MAX_RTDB_PHOTO_BYTES && file.type.startsWith('image/')) {
    bestBlob = file;
  }

  const bitmapUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Could not read the selected photo.'));
      el.src = bitmapUrl;
    });

    for (const preset of presets) {
      let width = img.naturalWidth || img.width;
      let height = img.naturalHeight || img.height;
      if (width > height && width > preset.maxDim) {
        height = Math.max(1, Math.round((height * preset.maxDim) / width));
        width = preset.maxDim;
      } else if (height >= width && height > preset.maxDim) {
        width = Math.max(1, Math.round((width * preset.maxDim) / height));
        height = preset.maxDim;
      }

      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) continue;
      ctx.drawImage(img, 0, 0, width, height);

      const candidate = await new Promise<Blob | null>((resolve) => {
        canvas.toBlob((b) => resolve(b), preset.type, preset.quality);
      });

      if (candidate && candidate.size > 0 && candidate.size < bestBlob.size) {
        bestBlob = candidate;
      }
      if (bestBlob.size <= MAX_RTDB_PHOTO_BYTES) {
        return bestBlob;
      }
    }
  } finally {
    URL.revokeObjectURL(bitmapUrl);
  }

  if (bestBlob.size > MAX_RTDB_PHOTO_BYTES) {
    throw new Error(
      'This photo is too large to send for offline delivery (limit: 1.2 MB). Please try a smaller photo.',
    );
  }

  return bestBlob;
}
