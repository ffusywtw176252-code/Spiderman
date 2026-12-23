import { z } from 'zod';

export const USERNAME_PATTERN = /^[a-z0-9_]+$/;

export const MAX_USERNAME_LEN = 30;
export const MIN_USERNAME_LEN = 3;
export const MAX_DISPLAY_NAME_LEN = 60;
export const MAX_BIO_LEN = 320;
export const MAX_LOCATION_LEN = 80;
export const MAX_POST_TITLE_LEN = 120;
export const MAX_POST_CONTENT_LEN = 2500;
export const MAX_COMMENT_LEN = 1000;
export const MAX_MESSAGE_LEN = 2000;
export const MAX_URL_LEN = 2048;
export const MAX_IMAGE_BYTES = 10 * 1024 * 1024; // 10 MB

export const ALLOWED_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];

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
  location: z.string().trim().max(MAX_LOCATION_LEN),
});

export const commentSchema = z.object({
  content: z.string().trim().min(1, 'Comment cannot be empty').max(MAX_COMMENT_LEN),
});

export const localFriendSchema = z.object({
  displayName: z.string().trim().min(1, 'Name is required').max(MAX_DISPLAY_NAME_LEN),
  username: z
    .string()
    .trim()
    .toLowerCase()
    .min(MIN_USERNAME_LEN, 'Username must be at least 3 characters')
    .max(MAX_USERNAME_LEN, 'Username must be 30 characters or fewer')
    .regex(USERNAME_PATTERN, 'Use lowercase letters, numbers, and underscores only'),
  bio: z.string().trim().max(MAX_BIO_LEN),
});

export const passwordRequirementSchema = z
  .string()
  .min(8, 'Password must be at least 8 characters')
  .max(128, 'Password is too long')
  .regex(/[A-Za-z]/, 'Password must include at least one letter')
  .regex(/[0-9]/, 'Password must include at least one number');

export const loginSchema = z.object({
  email: z.string().trim().toLowerCase().email('Enter a valid email address'),
  password: z.string().min(1, 'Password is required'),
});

export const signupSchema = z
  .object({
    fullName: z.string().trim().min(1, 'Full name is required').max(MAX_DISPLAY_NAME_LEN),
    username: z
      .string()
      .trim()
      .toLowerCase()
      .min(MIN_USERNAME_LEN, 'Username must be at least 3 characters')
      .max(MAX_USERNAME_LEN, 'Username must be 30 characters or fewer')
      .regex(USERNAME_PATTERN, 'Use lowercase letters, numbers, and underscores only'),
    email: z.string().trim().toLowerCase().email('Enter a valid email address'),
    password: passwordRequirementSchema,
    confirmPassword: z.string().min(1, 'Please confirm your password'),
  })
  .refine((data) => data.password === data.confirmPassword, {
    message: 'Passwords do not match',
    path: ['confirmPassword'],
  });

export const resetEmailSchema = z.object({
  email: z.string().trim().toLowerCase().email('Enter a valid email address'),
});

export const linkPasswordSchema = z
  .object({
    password: passwordRequirementSchema,
    confirmPassword: z.string().min(1, 'Please confirm your password'),
  })
  .refine((data) => data.password === data.confirmPassword, {
    message: 'Passwords do not match',
    path: ['confirmPassword'],
  });

export const changePasswordSchema = z
  .object({
    currentPassword: z.string().min(1, 'Current password is required'),
    newPassword: passwordRequirementSchema,
    confirmPassword: z.string().min(1, 'Please confirm your new password'),
  })
  .refine((data) => data.newPassword === data.confirmPassword, {
    message: 'Passwords do not match',
    path: ['confirmPassword'],
  })
  .refine((data) => data.currentPassword !== data.newPassword, {
    message: 'New password must be different from your current password',
    path: ['newPassword'],
  });

export function validateImageFile(file: File): string | null {
  if (!ALLOWED_IMAGE_TYPES.includes(file.type)) {
    return 'Please choose a JPEG, PNG, WebP, or GIF photo.';
  }
  if (file.size > MAX_IMAGE_BYTES) {
    return 'Photo must be 10 MB or smaller.';
  }
  return null;
}

export function sanitizeSafeHttpUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > MAX_URL_LEN) return null;
  const candidate = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    if (!parsed.hostname || !parsed.hostname.includes('.')) return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

export function extractFirstSafeUrl(text: string): string | null {
  const match = text.match(/https?:\/\/[^\s<>"']+/i);
  if (!match) return null;
  return sanitizeSafeHttpUrl(match[0]);
}

export function buildLinkPreview(safeUrl: string): { host: string; title: string } {
  try {
    const parsed = new URL(safeUrl);
    const host = parsed.hostname.replace(/^www\./i, '');
    const pathSegment = parsed.pathname
      .split('/')
      .filter(Boolean)
      .slice(-1)[0];
    const title = pathSegment
      ? decodeURIComponent(pathSegment).replace(/[-_]+/g, ' ').slice(0, 80)
      : host;
    return { host, title };
  } catch {
    return { host: safeUrl, title: safeUrl };
  }
}

export async function compressImage(
  file: File,
  maxDimension = 1440,
  quality = 0.82,
): Promise<Blob> {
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
          resolve(blob);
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
