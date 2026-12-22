import { z } from 'zod';
import type { VideoProvider } from './types.ts';

// Verbatim constants synced with firebase-blueprint.json
export const ID_PATTERN = /^[a-zA-Z0-9_-]+$/;
export const USERNAME_PATTERN = /^[a-z0-9_]+$/;

export const MAX_USERNAME_LEN = 30;
export const MIN_USERNAME_LEN = 3;
export const MAX_DISPLAY_NAME_LEN = 60;
export const MAX_BIO_LEN = 320;
export const MAX_WEBSITE_LEN = 256;
export const MAX_LOCATION_LEN = 80;
export const MAX_POST_CONTENT_LEN = 2500;
export const MAX_COMMENT_LEN = 1000;
export const MAX_MESSAGE_TEXT_LEN = 4000;
export const MAX_URL_LEN = 2048;
export const MAX_IMAGE_BYTES = 10 * 1024 * 1024; // 10 MB
export const MAX_AUDIO_BYTES = 10 * 1024 * 1024; // 10 MB
export const MAX_FILE_BYTES = 25 * 1024 * 1024; // 25 MB

export const ALLOWED_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];
export const ALLOWED_AUDIO_TYPES = [
  'audio/webm',
  'audio/mp4',
  'audio/ogg',
  'audio/mpeg',
  'audio/wav',
  'audio/x-m4a',
];

export const ALLOWED_FILE_TYPES = [
  ...ALLOWED_IMAGE_TYPES,
  ...ALLOWED_AUDIO_TYPES,
  'application/pdf',
  'text/plain',
  'application/zip',
  'application/x-zip-compressed',
  'application/json',
  'text/csv',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
];

export function sanitizeSafeUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (trimmed.length > MAX_URL_LEN) return '';
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
    return '';
  } catch {
    return '';
  }
}

export function isValidSafeUrl(raw: string): boolean {
  if (!raw.trim()) return true;
  return Boolean(sanitizeSafeUrl(raw));
}

export interface ParsedVideoUrl {
  provider: VideoProvider;
  embedUrl: string;
  originalUrl: string;
}

export function parseVideoUrl(raw: string): ParsedVideoUrl | null {
  const safe = sanitizeSafeUrl(raw);
  if (!safe) return null;

  try {
    const url = new URL(safe);
    const host = url.hostname.replace(/^www\./, '').toLowerCase();

    // YouTube watch, shorts, embed, or youtu.be
    if (host === 'youtube.com' || host === 'm.youtube.com') {
      const v = url.searchParams.get('v');
      if (v && /^[a-zA-Z0-9_-]{6,20}$/.test(v)) {
        return {
          provider: 'youtube',
          embedUrl: `https://www.youtube-nocookie.com/embed/${v}`,
          originalUrl: safe,
        };
      }
      const shortsMatch = url.pathname.match(/^\/(?:shorts|embed|live)\/([a-zA-Z0-9_-]{6,20})/);
      if (shortsMatch) {
        return {
          provider: 'youtube',
          embedUrl: `https://www.youtube-nocookie.com/embed/${shortsMatch[1]}`,
          originalUrl: safe,
        };
      }
    }
    if (host === 'youtu.be') {
      const id = url.pathname.slice(1).split('/')[0];
      if (/^[a-zA-Z0-9_-]{6,20}$/.test(id)) {
        return {
          provider: 'youtube',
          embedUrl: `https://www.youtube-nocookie.com/embed/${id}`,
          originalUrl: safe,
        };
      }
    }

    // Vimeo
    if (host === 'vimeo.com' || host === 'player.vimeo.com') {
      const vimeoMatch = url.pathname.match(/\/(?:video\/)?(\d{5,15})/);
      if (vimeoMatch) {
        return {
          provider: 'vimeo',
          embedUrl: `https://player.vimeo.com/video/${vimeoMatch[1]}`,
          originalUrl: safe,
        };
      }
    }

    // Direct MP4 URL
    if (url.pathname.toLowerCase().endsWith('.mp4')) {
      return {
        provider: 'mp4',
        embedUrl: safe,
        originalUrl: safe,
      };
    }

    return null;
  } catch {
    return null;
  }
}

export function extractFirstUrl(text: string): string | null {
  const match = text.match(/https?:\/\/[^\s<>"')]+/i);
  if (!match) return null;
  const safe = sanitizeSafeUrl(match[0]);
  return safe || null;
}

export function getUrlDomain(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '').slice(0, 120);
  } catch {
    return '';
  }
}

export const profileEditSchema = z.object({
  displayName: z.string().trim().min(1, 'Name is required').max(MAX_DISPLAY_NAME_LEN),
  username: z
    .string()
    .trim()
    .toLowerCase()
    .min(MIN_USERNAME_LEN, 'Username must be at least 3 characters')
    .max(MAX_USERNAME_LEN, 'Username must be 30 characters or fewer')
    .regex(USERNAME_PATTERN, 'Use lowercase letters, numbers, and underscores only'),
  bio: z.string().trim().max(MAX_BIO_LEN),
  website: z
    .string()
    .trim()
    .max(MAX_WEBSITE_LEN)
    .refine((v) => isValidSafeUrl(v), 'Enter a valid http:// or https:// URL'),
  location: z.string().trim().max(MAX_LOCATION_LEN),
});

export const postSchema = z.object({
  content: z.string().trim().max(MAX_POST_CONTENT_LEN),
  visibility: z.enum(['public', 'followers']),
});

export const commentSchema = z.object({
  content: z.string().trim().min(1, 'Comment cannot be empty').max(MAX_COMMENT_LEN),
});

export function validateUploadFile(
  file: File,
  kind: 'image' | 'audio' | 'file',
): string | null {
  if (kind === 'image') {
    if (!ALLOWED_IMAGE_TYPES.includes(file.type)) {
      return 'Only JPEG, PNG, WebP, or GIF images are supported.';
    }
    if (file.size > MAX_IMAGE_BYTES) {
      return 'Image must be 10 MB or smaller.';
    }
    return null;
  }

  if (kind === 'audio') {
    const baseMime = file.type.split(';')[0];
    if (baseMime && !ALLOWED_AUDIO_TYPES.includes(baseMime)) {
      return 'Unsupported audio format.';
    }
    if (file.size > MAX_AUDIO_BYTES) {
      return 'Voice message must be 10 MB or smaller.';
    }
    return null;
  }

  if (file.size > MAX_FILE_BYTES) {
    return 'File must be 25 MB or smaller.';
  }
  return null;
}

export async function compressImage(
  file: File,
  maxDimension = 1440,
  quality = 0.82,
): Promise<File> {
  if (!file.type.startsWith('image/') || file.type === 'image/gif') {
    return file;
  }

  return new Promise((resolve) => {
    const img = new Image();
    const objectUrl = URL.createObjectURL(file);

    img.onload = () => {
      URL.revokeObjectURL(objectUrl);
      let { width, height } = img;
      if (width <= maxDimension && height <= maxDimension && file.size < 450 * 1024) {
        resolve(file);
        return;
      }

      if (width > height && width > maxDimension) {
        height = Math.round((height * maxDimension) / width);
        width = maxDimension;
      } else if (height >= width && height > maxDimension) {
        width = Math.round((width * maxDimension) / height);
        height = maxDimension;
      }

      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        resolve(file);
        return;
      }

      ctx.drawImage(img, 0, 0, width, height);
      canvas.toBlob(
        (blob) => {
          if (!blob || blob.size >= file.size) {
            resolve(file);
            return;
          }
          const name = file.name.replace(/\.[^.]+$/, '') + '.webp';
          resolve(new File([blob], name, { type: 'image/webp' }));
        },
        'image/webp',
        quality,
      );
    };

    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      resolve(file);
    };

    img.src = objectUrl;
  });
}

export function generateDefaultUsername(email: string | null, uid: string): string {
  const local = (email?.split('@')[0] || 'member')
    .toLowerCase()
    .replace(/[^a-z0-9_]/g, '')
    .slice(0, 18);
  const base = local.length >= 3 ? local : 'member';
  const suffix = uid.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 6);
  return `${base}_${suffix}`.slice(0, MAX_USERNAME_LEN);
}
