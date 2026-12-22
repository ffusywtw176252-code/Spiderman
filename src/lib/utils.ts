import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';
import type { Timestamp } from 'firebase/firestore';

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export function generateId(prefix = ''): string {
  const random =
    typeof crypto !== 'undefined' && crypto.randomUUID
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 20)
      : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`;
  return prefix ? `${prefix}_${random}` : random;
}

export function getSortedPair(a: string, b: string): [string, string] {
  return a < b ? [a, b] : [b, a];
}

export function getConversationId(uidA: string, uidB: string): string {
  const [first, second] = getSortedPair(uidA, uidB);
  const clean = (s: string) => s.replace(/[^a-zA-Z0-9]/g, '').slice(0, 48);
  return `dm_${clean(first)}_${clean(second)}`;
}

export function getFriendshipId(uidA: string, uidB: string): string {
  const [first, second] = getSortedPair(uidA, uidB);
  const clean = (s: string) => s.replace(/[^a-zA-Z0-9]/g, '').slice(0, 48);
  return `fr_${clean(first)}_${clean(second)}`;
}

export function getFollowId(followerId: string, followingId: string): string {
  return `${followerId}_${followingId}`;
}

export function formatRelativeTime(ts: Timestamp | Date | number | null | undefined): string {
  if (!ts) return 'Just now';
  const date =
    ts instanceof Date
      ? ts
      : typeof ts === 'number'
      ? new Date(ts)
      : typeof (ts as Timestamp).toDate === 'function'
      ? (ts as Timestamp).toDate()
      : new Date();
  const diffSec = Math.max(0, Math.floor((Date.now() - date.getTime()) / 1000));

  if (diffSec < 45) return 'Just now';
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h`;
  if (diffSec < 604800) return `${Math.floor(diffSec / 86400)}d`;
  return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

export function formatClockTime(ts: Timestamp | Date | number | null | undefined): string {
  if (!ts) return '';
  const date =
    ts instanceof Date
      ? ts
      : typeof ts === 'number'
      ? new Date(ts)
      : typeof (ts as Timestamp).toDate === 'function'
      ? (ts as Timestamp).toDate()
      : new Date();
  return date.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
}

export function formatDuration(seconds: number): string {
  const total = Math.max(0, Math.round(seconds || 0));
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

export function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function extractErrorMessage(err: unknown): string {
  if (!err) return 'An unexpected error occurred.';
  if (err instanceof Error) {
    try {
      const parsed = JSON.parse(err.message);
      if (parsed?.error) {
        if (String(parsed.error).includes('Missing or insufficient permissions')) {
          return 'Permission denied. Make sure you are signed in with a verified Google account.';
        }
        return String(parsed.error);
      }
    } catch {
      return err.message;
    }
    return err.message;
  }
  return String(err);
}
