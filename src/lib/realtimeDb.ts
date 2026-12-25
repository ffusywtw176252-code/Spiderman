import {
  equalTo,
  get,
  onValue,
  orderByChild,
  query,
  ref,
  remove,
  set,
  update,
  type Database,
} from 'firebase/database';
import { firebaseConfig } from './firebaseConfig.ts';
import { getSharedRtdb } from './firebaseRtdb.ts';
import { base64ChunksToBlob, blobToBase64Chunks, decryptChunkedBlob, MAX_RTDB_PHOTO_BYTES } from './mediaCrypto.ts';
import { sanitizeMusicAttachmentForRtdb } from './musicApi.ts';
import { resolvePostPrivacy } from './postPrivacy.ts';
import type {
  NotificationEventRecord,
  NotificationSettingsRecord,
  PostPrivacy,
  PostStorageBucket,
  ProfileVisibility,
  PushSubscriptionRef,
  ReactionType,
  RealtimeCommentRecord,
  RealtimeConversationMeta,
  RealtimeFriend,
  RealtimeFriendRequest,
  RealtimeMessageRecord,
  RealtimePendingInboxItem,
  RealtimePostRecord,
  RealtimeReactionRecord,
  RealtimeUserMediaRecord,
  RealtimeUserProfile,
  RealtimeUserProfileDetails,
  UserMusicTrack,
} from './types.ts';

export class MediaPayloadMissingError extends Error {
  constructor(message = 'Media payload is no longer available.') {
    super(message);
    this.name = 'MediaPayloadMissingError';
  }
}

function getRtdb(): Database | null {
  return getSharedRtdb();
}

export function isRealtimeDbConfigured(): boolean {
  return Boolean(firebaseConfig.databaseURL && firebaseConfig.projectId);
}

export function getConversationId(uidA: string, uidB: string): string {
  return uidA < uidB ? `${uidA}__${uidB}` : `${uidB}__${uidA}`;
}

export function friendlyRealtimeError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err || '');
  const lower = raw.toLowerCase();
  if (lower.includes('permission_denied') || lower.includes('permission denied')) {
    return 'Access denied. Please verify your account is signed in and the database rules are published.';
  }
  if (lower.includes('404') || lower.includes('not found')) {
    return 'Messaging service is not enabled yet for this project.';
  }
  if (lower.includes('network') || lower.includes('offline') || lower.includes('disconnected')) {
    return 'You appear to be offline. Your message is saved and will retry automatically.';
  }
  return raw || 'Something went wrong. Please try again.';
}

function sanitizeUsernameCandidate(raw: string, uid: string): string {
  const cleaned = raw
    .toLowerCase()
    .replace(/[^a-z0-9_]/g, '')
    .slice(0, 24);
  if (cleaned.length >= 3) return cleaned;
  return `user_${uid.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 8)}`;
}

function safeHttpsPhoto(url: string | undefined | null): string {
  const trimmed = (url || '').trim();
  if (/^https:\/\/.+/i.test(trimmed)) return trimmed;
  return '';
}

// ---------------------------------------------------------------------------
// User Directory
// ---------------------------------------------------------------------------

export async function isUsernameAvailable(rawUsername: string): Promise<boolean | null> {
  const db = getRtdb();
  if (!db) return null;
  const cleaned = rawUsername.trim().toLowerCase();
  if (!/^[a-z0-9_]{3,30}$/.test(cleaned)) return false;
  try {
    const snap = await get(ref(db, `usernames/${cleaned}`));
    return !snap.exists();
  } catch {
    // Return null if rules block unauthenticated reads; server-side auth check runs on registration
    return null;
  }
}

export async function upsertRealtimeUserProfile(params: {
  uid: string;
  displayName: string;
  username: string;
  email?: string;
  bio: string;
  location?: string;
  photoURL?: string;
  createdAt?: number;
  strictUsername?: boolean;
}): Promise<RealtimeUserProfile> {
  const db = getRtdb();
  if (!db) throw new Error('Messaging service is not configured.');

  const safeDisplayName = params.displayName.trim().slice(0, 60) || 'Member';
  const baseUsername = params.strictUsername
    ? params.username.trim().toLowerCase()
    : sanitizeUsernameCandidate(params.username, params.uid);

  const userRef = ref(db, `users/${params.uid}`);
  const existingSnap = await get(userRef);
  const existing = existingSnap.exists() ? (existingSnap.val() as RealtimeUserProfile) : null;

  let finalUsername = baseUsername;

  // Claim unique username cleanly; reject on strict registration, append suffix for legacy auto-sync
  const candidateSnap = await get(ref(db, `usernames/${finalUsername}`));
  if (candidateSnap.exists() && candidateSnap.val() !== params.uid) {
    if (params.strictUsername) {
      throw new Error('That username is already taken. Please choose another username.');
    }
    const suffix = params.uid.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 5);
    finalUsername = `${baseUsername.slice(0, 24)}_${suffix}`;
  }

  const now = Date.now();
  const safeEmail = (params.email ?? existing?.email ?? '').trim().toLowerCase().slice(0, 160);
  const nextBio = (params.bio !== undefined ? params.bio : existing?.bio || '').trim().slice(0, 320);
  const nextLocation = (params.location !== undefined ? params.location : existing?.location || '')
    .trim()
    .slice(0, 80);

  const effectiveVisibility: ProfileVisibility = existing?.profileVisibility || 'public';
  const isPublicProfile = effectiveVisibility === 'public';

  const record: RealtimeUserProfile = {
    uid: params.uid,
    displayName: safeDisplayName,
    username: finalUsername,
    searchName: safeDisplayName.toLowerCase(),
    ...(safeEmail ? { email: safeEmail } : {}),
    bio: isPublicProfile ? nextBio : '',
    ...(isPublicProfile && nextLocation ? { location: nextLocation } : {}),
    photoURL: safeHttpsPhoto(params.photoURL ?? existing?.photoURL ?? ''),
    ...(existing?.hasAvatar !== undefined ? { hasAvatar: existing.hasAvatar } : {}),
    ...(existing?.avatarVersion !== undefined ? { avatarVersion: existing.avatarVersion } : {}),
    ...(existing?.hasCover !== undefined ? { hasCover: existing.hasCover } : {}),
    ...(existing?.coverVersion !== undefined ? { coverVersion: existing.coverVersion } : {}),
    ...(existing?.profileVisibility ? { profileVisibility: existing.profileVisibility } : {}),
    ...(existing?.allowFriendRequests !== undefined
      ? { allowFriendRequests: existing.allowFriendRequests }
      : {}),
    ...(existing?.postPrivacy ? { postPrivacy: existing.postPrivacy } : {}),
    ...(existing?.screenshotProtection !== undefined
      ? { screenshotProtection: existing.screenshotProtection }
      : {}),
    ...(existing?.profileTheme ? { profileTheme: existing.profileTheme } : {}),
    createdAt: existing?.createdAt ?? params.createdAt ?? now,
    updatedAt: now,
  };

  const detailsRecord: RealtimeUserProfileDetails = {
    bio: nextBio,
    location: nextLocation,
    updatedAt: now,
  };

  const updates: Record<string, unknown> = {
    [`users/${params.uid}`]: record,
    [`userProfileDetails/${params.uid}`]: detailsRecord,
    [`usernames/${finalUsername}`]: params.uid,
  };
  if (existing?.username && existing.username !== finalUsername) {
    updates[`usernames/${existing.username}`] = null;
  }

  await update(ref(db), updates);
  return record;
}

export async function getRealtimeUser(uid: string): Promise<RealtimeUserProfile | null> {
  const db = getRtdb();
  if (!db) return null;
  const snap = await get(ref(db, `users/${uid}`));
  return snap.exists() ? (snap.val() as RealtimeUserProfile) : null;
}

export function subscribeRealtimeUser(
  uid: string,
  onUpdate: (user: RealtimeUserProfile | null) => void,
): () => void {
  const db = getRtdb();
  if (!db || !uid) {
    onUpdate(null);
    return () => {};
  }
  const userRef = ref(db, `users/${uid}`);
  return onValue(
    userRef,
    (snap) => {
      onUpdate(snap.exists() ? (snap.val() as RealtimeUserProfile) : null);
    },
    () => {
      // Keep last known value silently if a transient read error occurs
    },
  );
}

export async function searchRealtimeUsers(
  rawQuery: string,
  currentUid: string,
): Promise<RealtimeUserProfile[]> {
  const db = getRtdb();
  if (!db) throw new Error('Messaging service is not configured.');

  const snap = await get(ref(db, 'users'));
  if (!snap.exists()) return [];

  const normalized = rawQuery.trim().toLowerCase().replace(/^@+/, '');
  const all = Object.values(snap.val() as Record<string, RealtimeUserProfile>).filter(
    (u) => u && u.uid && u.uid !== currentUid,
  );

  const filtered = normalized
    ? all.filter(
        (u) =>
          (u.displayName || '').toLowerCase().includes(normalized) ||
          (u.username || '').toLowerCase().includes(normalized),
      )
    : all;

  return filtered.sort((a, b) => (a.displayName || '').localeCompare(b.displayName || ''));
}

// ---------------------------------------------------------------------------
// Friend Requests & Accepted Friendships
// ---------------------------------------------------------------------------

export function subscribeIncomingRequests(
  myUid: string,
  onUpdate: (requests: RealtimeFriendRequest[]) => void,
  onError?: (err: unknown) => void,
): () => void {
  const db = getRtdb();
  if (!db) {
    onUpdate([]);
    return () => {};
  }
  const r = ref(db, `friendRequests/${myUid}`);
  return onValue(
    r,
    (snap) => {
      if (!snap.exists()) {
        onUpdate([]);
        return;
      }
      const list = Object.values(snap.val() as Record<string, RealtimeFriendRequest>)
        .filter((req) => req && req.status === 'pending')
        .sort((a, b) => b.updatedAt - a.updatedAt);
      onUpdate(list);
    },
    (err) => onError?.(err),
  );
}

export function subscribeSentRequests(
  myUid: string,
  onUpdate: (requests: RealtimeFriendRequest[]) => void,
  onError?: (err: unknown) => void,
): () => void {
  const db = getRtdb();
  if (!db) {
    onUpdate([]);
    return () => {};
  }
  const r = ref(db, `sentFriendRequests/${myUid}`);
  return onValue(
    r,
    (snap) => {
      if (!snap.exists()) {
        onUpdate([]);
        return;
      }
      const list = Object.values(snap.val() as Record<string, RealtimeFriendRequest>)
        .filter((req) => req && req.status === 'pending')
        .sort((a, b) => b.updatedAt - a.updatedAt);
      onUpdate(list);
    },
    (err) => onError?.(err),
  );
}

export function subscribeFriends(
  myUid: string,
  onUpdate: (friends: RealtimeFriend[]) => void,
  onError?: (err: unknown) => void,
): () => void {
  const db = getRtdb();
  if (!db) {
    onUpdate([]);
    return () => {};
  }
  const r = ref(db, `friends/${myUid}`);
  return onValue(
    r,
    (snap) => {
      if (!snap.exists()) {
        onUpdate([]);
        return;
      }
      const list = Object.values(snap.val() as Record<string, RealtimeFriend>)
        .filter((f) => f && f.friendUid)
        .sort((a, b) => b.since - a.since);
      onUpdate(list);
    },
    (err) => onError?.(err),
  );
}

export async function sendRealtimeFriendRequest(fromUid: string, toUid: string): Promise<void> {
  const db = getRtdb();
  if (!db) throw new Error('Messaging service is not configured.');
  if (!fromUid || !toUid || fromUid === toUid) {
    throw new Error('Cannot send a friend request to yourself.');
  }

  const [existingFriendSnap, existingOutSnap, existingInSnap, allowReqSnap] = await Promise.all([
    get(ref(db, `friends/${fromUid}/${toUid}`)),
    get(ref(db, `sentFriendRequests/${fromUid}/${toUid}`)),
    get(ref(db, `friendRequests/${fromUid}/${toUid}`)),
    get(ref(db, `users/${toUid}/allowFriendRequests`)).catch(() => null),
  ]);

  if (existingFriendSnap.exists()) {
    throw new Error('You are already friends.');
  }
  if (existingOutSnap.exists() && existingOutSnap.val()?.status === 'pending') {
    throw new Error('Friend request already sent.');
  }
  if (existingInSnap.exists() && existingInSnap.val()?.status === 'pending') {
    throw new Error('This person already sent you a friend request.');
  }
  if (allowReqSnap && allowReqSnap.exists() && allowReqSnap.val() === false) {
    throw new Error('This user is not accepting friend requests right now.');
  }

  const now = Date.now();
  const payload: RealtimeFriendRequest = {
    fromUid,
    toUid,
    status: 'pending',
    createdAt: now,
    updatedAt: now,
  };

  await update(ref(db), {
    [`friendRequests/${toUid}/${fromUid}`]: payload,
    [`sentFriendRequests/${fromUid}/${toUid}`]: payload,
  });
}

export async function acceptRealtimeFriendRequest(myUid: string, fromUid: string): Promise<string> {
  const db = getRtdb();
  if (!db) throw new Error('Messaging service is not configured.');

  const now = Date.now();
  const convId = getConversationId(myUid, fromUid);

  const reqSnap = await get(ref(db, `friendRequests/${myUid}/${fromUid}`));
  if (!reqSnap.exists()) {
    throw new Error('Friend request is no longer available.');
  }
  const existing = reqSnap.val() as RealtimeFriendRequest;

  const acceptedReq: RealtimeFriendRequest = {
    fromUid,
    toUid: myUid,
    status: 'accepted',
    createdAt: existing.createdAt || now,
    updatedAt: now,
  };

  await update(ref(db), {
    [`friendRequests/${myUid}/${fromUid}`]: acceptedReq,
    [`sentFriendRequests/${fromUid}/${myUid}`]: acceptedReq,
    [`friends/${myUid}/${fromUid}`]: {
      friendUid: fromUid,
      since: now,
      conversationId: convId,
    },
    [`friends/${fromUid}/${myUid}`]: {
      friendUid: myUid,
      since: now,
      conversationId: convId,
    },
    [`conversations/${convId}/meta/participants/${myUid}`]: true,
    [`conversations/${convId}/meta/participants/${fromUid}`]: true,
    [`conversations/${convId}/meta/createdAt`]: now,
  });

  return convId;
}

export async function rejectRealtimeFriendRequest(myUid: string, fromUid: string): Promise<void> {
  const db = getRtdb();
  if (!db) throw new Error('Messaging service is not configured.');

  const now = Date.now();
  const reqSnap = await get(ref(db, `friendRequests/${myUid}/${fromUid}`));
  if (!reqSnap.exists()) return;
  const existing = reqSnap.val() as RealtimeFriendRequest;

  const rejectedReq: RealtimeFriendRequest = {
    fromUid,
    toUid: myUid,
    status: 'rejected',
    createdAt: existing.createdAt || now,
    updatedAt: now,
  };

  await update(ref(db), {
    [`friendRequests/${myUid}/${fromUid}`]: rejectedReq,
    [`sentFriendRequests/${fromUid}/${myUid}`]: rejectedReq,
  });
}

export async function cancelRealtimeFriendRequest(fromUid: string, toUid: string): Promise<void> {
  const db = getRtdb();
  if (!db) throw new Error('Messaging service is not configured.');
  await update(ref(db), {
    [`friendRequests/${toUid}/${fromUid}`]: null,
    [`sentFriendRequests/${fromUid}/${toUid}`]: null,
  });
}

export async function removeRealtimeFriend(myUid: string, friendUid: string): Promise<void> {
  const db = getRtdb();
  if (!db) throw new Error('Messaging service is not configured.');
  await update(ref(db), {
    [`friends/${myUid}/${friendUid}`]: null,
    [`friends/${friendUid}/${myUid}`]: null,
  });
}

// ---------------------------------------------------------------------------
// Real-time Messaging, Chunked Encrypted Media & Offline Inbox
// ---------------------------------------------------------------------------

export function subscribeConversationMessages(
  convId: string,
  onMessages: (messages: RealtimeMessageRecord[]) => void,
  onError?: (err: unknown) => void,
): () => void {
  const db = getRtdb();
  if (!db) {
    onMessages([]);
    return () => {};
  }
  const r = ref(db, `conversations/${convId}/messages`);
  return onValue(
    r,
    (snap) => {
      if (!snap.exists()) {
        onMessages([]);
        return;
      }
      const list = Object.values(snap.val() as Record<string, RealtimeMessageRecord>)
        .filter((m) => m && m.id)
        .sort((a, b) => a.createdAt - b.createdAt);
      onMessages(list);
    },
    (err) => onError?.(err),
  );
}

export function subscribeConversationMeta(
  convId: string,
  onMeta: (meta: RealtimeConversationMeta | null) => void,
): () => void {
  const db = getRtdb();
  if (!db) {
    onMeta(null);
    return () => {};
  }
  const r = ref(db, `conversations/${convId}/meta`);
  return onValue(r, (snap) => {
    onMeta(snap.exists() ? (snap.val() as RealtimeConversationMeta) : null);
  });
}

export function subscribePendingInbox(
  myUid: string,
  onItems: (items: RealtimePendingInboxItem[]) => void,
  onError?: (err: unknown) => void,
): () => void {
  const db = getRtdb();
  if (!db) {
    onItems([]);
    return () => {};
  }
  const r = ref(db, `inboxPending/${myUid}`);
  return onValue(
    r,
    (snap) => {
      if (!snap.exists()) {
        onItems([]);
        return;
      }
      const list = Object.values(snap.val() as Record<string, RealtimePendingInboxItem>)
        .filter((item) => item && item.msgId && item.conversationId)
        .sort((a, b) => a.createdAt - b.createdAt);
      onItems(list);
    },
    (err) => onError?.(err),
  );
}

export function subscribeConnectionState(onChange: (connected: boolean) => void): () => void {
  const db = getRtdb();
  if (!db) {
    onChange(false);
    return () => {};
  }
  return onValue(ref(db, '.info/connected'), (snap) => {
    onChange(Boolean(snap.val()));
  });
}

export async function uploadEncryptedMediaChunks(
  convId: string,
  msgId: string,
  chunks: string[],
): Promise<void> {
  const db = getRtdb();
  if (!db) throw new Error('Messaging service is not configured.');
  if (!Array.isArray(chunks) || chunks.length === 0) {
    throw new Error('Selected media could not be prepared for upload.');
  }

  // Sequential upload so interrupted connections can retry cleanly without partial commit
  for (let i = 0; i < chunks.length; i += 1) {
    const chunk = chunks[i];
    if (typeof chunk !== 'string' || chunk.length === 0 || chunk.length > 262144) {
      throw new Error('Media chunk size exceeded the transfer limit. Please choose a smaller file.');
    }
    let lastErr: unknown = null;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        await update(ref(db, `conversations/${convId}/mediaPayloads/${msgId}/chunks`), {
          [String(i)]: chunk,
        });
        lastErr = null;
        break;
      } catch (err) {
        lastErr = err;
        await new Promise((r) => window.setTimeout(r, 400 * (attempt + 1)));
      }
    }
    if (lastErr) throw lastErr;
  }
}

export async function publishRealtimeMessage(
  record: RealtimeMessageRecord,
): Promise<void> {
  const db = getRtdb();
  if (!db) throw new Error('Messaging service is not configured.');

  const summary =
    record.type === 'photo'
      ? record.text || 'Photo'
      : record.type === 'voice'
      ? 'Voice message'
      : record.type === 'link'
      ? record.linkHost || record.text
      : record.text;

  const pendingItem: RealtimePendingInboxItem = {
    conversationId: record.conversationId,
    senderId: record.senderId,
    msgId: record.id,
    type: record.type,
    createdAt: record.createdAt,
    hasMedia: record.type === 'photo' || record.type === 'voice',
  };

  await update(ref(db), {
    [`conversations/${record.conversationId}/messages/${record.id}`]: record,
    [`conversations/${record.conversationId}/meta/participants/${record.senderId}`]: true,
    [`conversations/${record.conversationId}/meta/participants/${record.recipientId}`]: true,
    [`conversations/${record.conversationId}/meta/lastMessageId`]: record.id,
    [`conversations/${record.conversationId}/meta/lastMessageText`]: summary.slice(0, 120),
    [`conversations/${record.conversationId}/meta/lastMessageType`]: record.type,
    [`conversations/${record.conversationId}/meta/lastMessageAt`]: record.createdAt,
    [`conversations/${record.conversationId}/meta/lastSenderId`]: record.senderId,
    [`inboxPending/${record.recipientId}/${record.id}`]: pendingItem,
  });
}

export async function getRealtimeMessage(
  convId: string,
  msgId: string,
): Promise<RealtimeMessageRecord | null> {
  const db = getRtdb();
  if (!db) return null;
  const snap = await get(ref(db, `conversations/${convId}/messages/${msgId}`));
  return snap.exists() ? (snap.val() as RealtimeMessageRecord) : null;
}

export async function downloadAndDecryptMessageMedia(
  record: RealtimeMessageRecord,
): Promise<Blob> {
  const db = getRtdb();
  if (!db) throw new Error('Messaging service is not configured.');

  if (!record.encKey || !record.encIv || !record.mediaChunks || record.mediaChunks < 1) {
    throw new MediaPayloadMissingError('Media details are incomplete.');
  }

  const snap = await get(
    ref(db, `conversations/${record.conversationId}/mediaPayloads/${record.id}/chunks`),
  );
  if (!snap.exists()) {
    throw new MediaPayloadMissingError(
      record.status === 'sent'
        ? 'Media is still uploading. Please try again in a moment.'
        : 'This media is no longer available on this device.',
    );
  }

  const rawVal = snap.val() as Record<string, string> | string[];
  const ordered: string[] = [];
  for (let i = 0; i < record.mediaChunks; i += 1) {
    const piece = Array.isArray(rawVal) ? rawVal[i] : rawVal?.[String(i)];
    if (typeof piece !== 'string' || piece.length === 0) {
      throw new MediaPayloadMissingError('Media transfer was interrupted. Please retry.');
    }
    ordered.push(piece);
  }

  return decryptChunkedBlob({
    chunks: ordered,
    keyBase64: record.encKey,
    ivBase64: record.encIv,
    mimeType:
      record.mimeType ||
      (record.type === 'voice' ? 'audio/webm' : 'image/webp'),
  });
}

export async function acknowledgeMessageDelivered(params: {
  convId: string;
  msgId: string;
  myUid: string;
  currentStatus: 'sent' | 'delivered' | 'read';
  cleanupMediaPayload: boolean;
}): Promise<void> {
  const db = getRtdb();
  if (!db) return;

  const updates: Record<string, unknown> = {
    [`inboxPending/${params.myUid}/${params.msgId}`]: null,
  };
  if (params.currentStatus === 'sent') {
    updates[`conversations/${params.convId}/messages/${params.msgId}/status`] = 'delivered';
    updates[`conversations/${params.convId}/messages/${params.msgId}/deliveredAt`] = Date.now();
  }
  if (params.cleanupMediaPayload) {
    updates[`conversations/${params.convId}/mediaPayloads/${params.msgId}`] = null;
  }

  await update(ref(db), updates);
}

export async function acknowledgeMessageRead(convId: string, msgId: string): Promise<void> {
  const db = getRtdb();
  if (!db) return;
  const now = Date.now();
  await update(ref(db, `conversations/${convId}/messages/${msgId}`), {
    status: 'read',
    readAt: now,
  });
}

export async function deleteRealtimeMessage(
  convId: string,
  msgId: string,
  recipientId: string,
): Promise<void> {
  const db = getRtdb();
  if (!db) return;
  await remove(ref(db, `conversations/${convId}/messages/${msgId}`));
  await remove(ref(db, `conversations/${convId}/mediaPayloads/${msgId}`)).catch(() => {});
  if (recipientId) {
    await remove(ref(db, `inboxPending/${recipientId}/${msgId}`)).catch(() => {});
  }
}

export async function deleteRealtimeMessageForEveryone(params: {
  convId: string;
  msgId: string;
  senderId: string;
  recipientId: string;
  isLastMessage?: boolean;
}): Promise<number> {
  const db = getRtdb();
  if (!db) throw new Error('Database is not configured.');
  const deletedAt = Date.now();
  await update(ref(db, `conversations/${params.convId}/messages/${params.msgId}`), {
    text: '',
    linkUrl: null,
    linkHost: null,
    linkTitle: null,
    mimeType: null,
    mediaSize: null,
    mediaChunks: null,
    audioDurationSec: null,
    encKey: null,
    encIv: null,
    deletedForEveryone: true,
    deletedAt,
    deletedBy: params.senderId,
  });
  await remove(ref(db, `conversations/${params.convId}/mediaPayloads/${params.msgId}`)).catch(
    () => {},
  );
  if (params.recipientId) {
    await remove(ref(db, `inboxPending/${params.recipientId}/${params.msgId}`)).catch(() => {});
  }
  if (params.isLastMessage) {
    await update(ref(db, `conversations/${params.convId}/meta`), {
      lastMessageText: 'This message was deleted',
      participants: {
        [params.senderId]: true,
        [params.recipientId]: true,
      },
    }).catch(() => {});
  }
  return deletedAt;
}

export async function hideMessageForMe(
  uid: string,
  scopeId: string,
  msgId: string,
): Promise<void> {
  const db = getRtdb();
  if (!db || !uid || !scopeId || !msgId) return;
  await set(ref(db, `messageHidden/${uid}/${scopeId}/${msgId}`), true);
}

export function subscribeHiddenMessages(
  uid: string,
  scopeId: string,
  onUpdate: (hiddenIds: Set<string>) => void,
): () => void {
  const db = getRtdb();
  if (!db || !uid || !scopeId) {
    onUpdate(new Set());
    return () => {};
  }
  const hiddenRef = ref(db, `messageHidden/${uid}/${scopeId}`);
  return onValue(
    hiddenRef,
    (snap) => {
      if (!snap.exists()) {
        onUpdate(new Set());
        return;
      }
      const val = snap.val() as Record<string, boolean>;
      const next = new Set<string>();
      for (const [k, v] of Object.entries(val || {})) {
        if (v === true) next.add(k);
      }
      onUpdate(next);
    },
    () => {
      onUpdate(new Set());
    },
  );
}

// ---------------------------------------------------------------------------
// Post Comments (Author-Only Delete Enforced in RTDB Rules)
// ---------------------------------------------------------------------------

export function subscribePostComments(
  postAuthorId: string,
  postId: string,
  onUpdate: (comments: RealtimeCommentRecord[]) => void,
  onError?: (err: unknown) => void,
): () => void {
  const db = getRtdb();
  if (!db || !postAuthorId || !postId) {
    onUpdate([]);
    return () => {};
  }
  const commentsRef = ref(db, `postComments/${postAuthorId}/${postId}`);
  return onValue(
    commentsRef,
    (snap) => {
      if (!snap.exists()) {
        onUpdate([]);
        return;
      }
      const raw = snap.val() as Record<string, RealtimeCommentRecord>;
      const list = Object.values(raw || {})
        .filter((c) => Boolean(c && c.id && c.authorId))
        .sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
      onUpdate(list);
    },
    (err) => onError?.(err),
  );
}

export async function publishPostComment(params: {
  postAuthorId: string;
  postId: string;
  authorId: string;
  authorName: string;
  authorUsername: string;
  authorPhotoURL?: string | null;
  content: string;
}): Promise<RealtimeCommentRecord> {
  const db = getRtdb();
  if (!db) throw new Error('Database is not configured.');
  const commentId =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? `cmt_${crypto.randomUUID().replace(/-/g, '')}`
      : `cmt_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const now = Date.now();
  const record: RealtimeCommentRecord = {
    id: commentId,
    postId: params.postId,
    postAuthorId: params.postAuthorId,
    authorId: params.authorId,
    authorName: params.authorName.trim().slice(0, 60) || 'Member',
    authorUsername: params.authorUsername.trim().toLowerCase().slice(0, 40) || 'member',
    authorPhotoURL: safeHttpsPhoto(params.authorPhotoURL || ''),
    content: params.content.trim().slice(0, 1000),
    createdAt: now,
    updatedAt: now,
  };
  await set(ref(db, `postComments/${params.postAuthorId}/${params.postId}/${commentId}`), record);
  return record;
}

export async function deleteRealtimePostComment(
  postAuthorId: string,
  postId: string,
  commentId: string,
): Promise<void> {
  const db = getRtdb();
  if (!db) throw new Error('Database is not configured.');
  await remove(ref(db, `postComments/${postAuthorId}/${postId}/${commentId}`));
}

// ---------------------------------------------------------------------------
// Post Reactions (7 Reactions, One Per User Per Post, Owner-Only Writes)
// ---------------------------------------------------------------------------

export function subscribePostReactions(
  postAuthorId: string,
  postId: string,
  onUpdate: (reactions: RealtimeReactionRecord[]) => void,
  onError?: (err: unknown) => void,
): () => void {
  const db = getRtdb();
  if (!db || !postAuthorId || !postId) {
    onUpdate([]);
    return () => {};
  }
  const reactionsRef = ref(db, `postReactions/${postAuthorId}/${postId}`);
  return onValue(
    reactionsRef,
    (snap) => {
      if (!snap.exists()) {
        onUpdate([]);
        return;
      }
      const raw = snap.val() as Record<string, RealtimeReactionRecord>;
      const list = Object.values(raw || {})
        .filter((r) => Boolean(r && r.uid && r.type))
        .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
      onUpdate(list);
    },
    (err) => onError?.(err),
  );
}

export async function setRealtimePostReaction(params: {
  postAuthorId: string;
  postId: string;
  uid: string;
  type: ReactionType;
  displayName: string;
  username: string;
  photoURL?: string | null;
  existingCreatedAt?: number | null;
}): Promise<RealtimeReactionRecord> {
  const db = getRtdb();
  if (!db) throw new Error('Database is not configured.');
  const now = Date.now();
  const record: RealtimeReactionRecord = {
    uid: params.uid,
    type: params.type,
    displayName: params.displayName.trim().slice(0, 60) || 'Member',
    username: params.username.trim().toLowerCase().slice(0, 40) || 'member',
    photoURL: safeHttpsPhoto(params.photoURL || ''),
    createdAt: params.existingCreatedAt || now,
    updatedAt: now,
  };
  await set(ref(db, `postReactions/${params.postAuthorId}/${params.postId}/${params.uid}`), record);
  return record;
}

export async function removeRealtimePostReaction(
  postAuthorId: string,
  postId: string,
  uid: string,
): Promise<void> {
  const db = getRtdb();
  if (!db) throw new Error('Database is not configured.');
  await remove(ref(db, `postReactions/${postAuthorId}/${postId}/${uid}`));
}

// ---------------------------------------------------------------------------
// Home Feed Posts (Privacy-Enforced Buckets: public / friends / only_me / legacy)
// ---------------------------------------------------------------------------

function getPostPaths(params: {
  id: string;
  authorId: string;
  privacy?: PostPrivacy;
  storageBucket?: PostStorageBucket;
}): { postPath: string; mediaBasePath: string; mediaChunksPath: string; bucket: PostStorageBucket } {
  if (params.storageBucket === 'legacy') {
    return {
      postPath: `posts/${params.id}`,
      mediaBasePath: `postMedia/${params.id}`,
      mediaChunksPath: `postMedia/${params.id}/chunks`,
      bucket: 'legacy',
    };
  }

  const resolved: PostPrivacy =
    params.storageBucket === 'public' ||
    params.storageBucket === 'friends' ||
    params.storageBucket === 'only_me'
      ? params.storageBucket
      : resolvePostPrivacy({ privacy: params.privacy });

  if (resolved === 'public') {
    return {
      postPath: `publicPosts/${params.id}`,
      mediaBasePath: `publicPostMedia/${params.id}`,
      mediaChunksPath: `publicPostMedia/${params.id}/chunks`,
      bucket: 'public',
    };
  }
  if (resolved === 'friends') {
    return {
      postPath: `userFriendPosts/${params.authorId}/${params.id}`,
      mediaBasePath: `friendPostMedia/${params.authorId}/${params.id}`,
      mediaChunksPath: `friendPostMedia/${params.authorId}/${params.id}/chunks`,
      bucket: 'friends',
    };
  }
  return {
    postPath: `userPrivatePosts/${params.authorId}/${params.id}`,
    mediaBasePath: `privatePostMedia/${params.authorId}/${params.id}`,
    mediaChunksPath: `privatePostMedia/${params.authorId}/${params.id}/chunks`,
    bucket: 'only_me',
  };
}

function tagPostsFromSnapshot(
  rawVal: unknown,
  bucket: PostStorageBucket,
  requiredAuthorUid?: string,
): RealtimePostRecord[] {
  if (!rawVal || typeof rawVal !== 'object') return [];
  const out: RealtimePostRecord[] = [];
  for (const item of Object.values(rawVal as Record<string, RealtimePostRecord>)) {
    if (!item || !item.id || !item.authorId) continue;
    if (requiredAuthorUid && item.authorId !== requiredAuthorUid) continue;
    const effectivePrivacy: PostPrivacy | undefined =
      bucket === 'legacy'
        ? item.privacy
        : bucket;
    out.push({
      ...item,
      privacy: effectivePrivacy,
      storageBucket: bucket,
    });
  }
  return out;
}

function mergeAndSortPosts(groups: RealtimePostRecord[][]): RealtimePostRecord[] {
  const byId = new Map<string, RealtimePostRecord>();
  for (const group of groups) {
    for (const post of group) {
      if (!post || !post.id || !post.authorId) continue;
      if (!byId.has(post.id)) {
        byId.set(post.id, post);
      }
    }
  }
  return Array.from(byId.values()).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
}

function isMissingIndexError(err: unknown): boolean {
  const msg = (err instanceof Error ? err.message : String(err || '')).toLowerCase();
  return msg.includes('index not defined');
}

export async function updateRealtimeUserPostPrivacy(
  uid: string,
  postPrivacy: PostPrivacy,
): Promise<void> {
  const db = getRtdb();
  if (!db || !uid) return;
  await update(ref(db, `users/${uid}`), {
    postPrivacy,
    updatedAt: Date.now(),
  });
}

export async function fetchRealtimeUserPostPrivacy(uid: string): Promise<PostPrivacy | null> {
  const db = getRtdb();
  if (!db || !uid) return null;
  try {
    const snap = await get(ref(db, `users/${uid}/postPrivacy`));
    const val = snap.val();
    if (val === 'public' || val === 'friends' || val === 'only_me') return val;
    return null;
  } catch {
    return null;
  }
}

export async function uploadPostMediaChunks(
  postId: string,
  chunks: string[],
  options: { authorId: string; privacy: PostPrivacy },
): Promise<void> {
  const db = getRtdb();
  if (!db) throw new Error('Database is not configured.');
  if (!Array.isArray(chunks) || chunks.length === 0) {
    throw new Error('Selected photo could not be prepared for upload.');
  }

  const { mediaChunksPath } = getPostPaths({
    id: postId,
    authorId: options.authorId,
    privacy: options.privacy,
    storageBucket: options.privacy,
  });

  for (let i = 0; i < chunks.length; i += 1) {
    const chunk = chunks[i];
    if (typeof chunk !== 'string' || chunk.length === 0 || chunk.length > 262144) {
      throw new Error('Photo chunk exceeded the upload limit. Please choose a smaller photo.');
    }
    await update(ref(db, mediaChunksPath), {
      [String(i)]: chunk,
    });
  }
}

export async function downloadPostMediaBlob(record: RealtimePostRecord): Promise<Blob> {
  const db = getRtdb();
  if (!db) throw new Error('Database is not configured.');
  if (!record.hasPhoto || !record.mediaChunks || record.mediaChunks < 1) {
    throw new MediaPayloadMissingError('Post photo details are incomplete.');
  }
  const { mediaChunksPath } = getPostPaths(record);
  const snap = await get(ref(db, mediaChunksPath));
  if (!snap.exists()) {
    throw new MediaPayloadMissingError('Post photo is unavailable.');
  }
  const rawVal = snap.val() as Record<string, string> | string[];
  const ordered: string[] = [];
  for (let i = 0; i < record.mediaChunks; i += 1) {
    const piece = Array.isArray(rawVal) ? rawVal[i] : rawVal?.[String(i)];
    if (typeof piece !== 'string' || piece.length === 0) {
      throw new MediaPayloadMissingError('Post photo is incomplete.');
    }
    ordered.push(piece);
  }
  return base64ChunksToBlob(ordered, record.mimeType || 'image/webp');
}

export async function publishRealtimePost(record: RealtimePostRecord): Promise<void> {
  const db = getRtdb();
  if (!db) throw new Error('Database is not configured.');
  const privacy = resolvePostPrivacy(record);
  const { postPath } = getPostPaths({
    id: record.id,
    authorId: record.authorId,
    privacy,
    storageBucket: privacy,
  });
  const safeRecord: RealtimePostRecord = {
    ...record,
    authorPhotoURL: safeHttpsPhoto(record.authorPhotoURL),
    title: (record.title || '').trim().slice(0, 120),
    description: (record.description || '').trim().slice(0, 2500),
    content: (record.content || '').trim().slice(0, 2500),
    privacy,
    storageBucket: privacy,
  };
  const cleanMusic = sanitizeMusicAttachmentForRtdb(record.music);
  if (cleanMusic) {
    safeRecord.music = cleanMusic;
  } else {
    delete safeRecord.music;
  }
  await update(ref(db), {
    [postPath]: safeRecord,
  });
}

export async function updateRealtimePost(params: {
  postId: string;
  authorId: string;
  privacy?: PostPrivacy;
  storageBucket?: PostStorageBucket;
  title: string;
  description: string;
  content: string;
}): Promise<void> {
  const db = getRtdb();
  if (!db) throw new Error('Database is not configured.');
  const { postPath } = getPostPaths({
    id: params.postId,
    authorId: params.authorId,
    privacy: params.privacy,
    storageBucket: params.storageBucket,
  });
  await update(ref(db, postPath), {
    title: params.title.trim().slice(0, 120),
    description: params.description.trim().slice(0, 2500),
    content: params.content.trim().slice(0, 2500),
    updatedAt: Date.now(),
  });
}

export async function deleteRealtimePost(params: {
  postId: string;
  authorId: string;
  privacy?: PostPrivacy;
  storageBucket?: PostStorageBucket;
}): Promise<void> {
  const db = getRtdb();
  if (!db) throw new Error('Database is not configured.');
  const { postPath, mediaBasePath } = getPostPaths({
    id: params.postId,
    authorId: params.authorId,
    privacy: params.privacy,
    storageBucket: params.storageBucket,
  });
  await update(ref(db), {
    [postPath]: null,
    [mediaBasePath]: null,
  });
  // Clean up comments and reactions AFTER the post node is removed so RTDB rules verify post absence
  await remove(ref(db, `postComments/${params.authorId}/${params.postId}`)).catch(() => {});
  await remove(ref(db, `postReactions/${params.authorId}/${params.postId}`)).catch(() => {});
}

/**
 * Subscribes strictly to the posts the viewer is authorized to read in Firebase RTDB:
 * - publicPosts (readable by everyone, including signed-out visitors)
 * - userFriendPosts/{viewerUid} + userFriendPosts/{acceptedFriendUid} (authenticated owner & accepted friends only)
 * - userPrivatePosts/{viewerUid} (owner only)
 * - legacy posts owned by viewerUid (owner only)
 */
export function subscribeAuthorizedFeedPosts(
  viewerUid: string | null,
  onUpdate: (posts: RealtimePostRecord[], friendUids: string[]) => void,
  onError?: (err: unknown) => void,
): () => void {
  const db = getRtdb();
  if (!db) {
    onUpdate([], []);
    return () => {};
  }

  let disposed = false;
  let publicList: RealtimePostRecord[] = [];
  let ownFriendList: RealtimePostRecord[] = [];
  let ownPrivateList: RealtimePostRecord[] = [];
  let ownLegacyList: RealtimePostRecord[] = [];
  const friendPostsMap = new Map<string, RealtimePostRecord[]>();
  const friendUnsubs = new Map<string, () => void>();
  let currentFriendUids: string[] = [];

  const emit = () => {
    if (disposed) return;
    const allGroups: RealtimePostRecord[][] = [
      publicList,
      ownFriendList,
      ownPrivateList,
      ownLegacyList,
      ...Array.from(friendPostsMap.values()),
    ];
    onUpdate(mergeAndSortPosts(allGroups), [...currentFriendUids]);
  };

  const unsubs: Array<() => void> = [];

  // 1. Public posts — readable by everyone (signed-in or signed-out)
  unsubs.push(
    onValue(
      ref(db, 'publicPosts'),
      (snap) => {
        publicList = snap.exists() ? tagPostsFromSnapshot(snap.val(), 'public') : [];
        emit();
      },
      (err) => onError?.(err),
    ),
  );

  if (viewerUid) {
    // 2. Own Friends-only posts
    unsubs.push(
      onValue(
        ref(db, `userFriendPosts/${viewerUid}`),
        (snap) => {
          ownFriendList = snap.exists()
            ? tagPostsFromSnapshot(snap.val(), 'friends', viewerUid)
            : [];
          emit();
        },
        () => {
          ownFriendList = [];
          emit();
        },
      ),
    );

    // 3. Own Only Me posts
    unsubs.push(
      onValue(
        ref(db, `userPrivatePosts/${viewerUid}`),
        (snap) => {
          ownPrivateList = snap.exists()
            ? tagPostsFromSnapshot(snap.val(), 'only_me', viewerUid)
            : [];
          emit();
        },
        () => {
          ownPrivateList = [];
          emit();
        },
      ),
    );

    // 4. Own legacy posts (from before privacy buckets)
    const legacyQuery = query(
      ref(db, 'posts'),
      orderByChild('authorId'),
      equalTo(viewerUid),
    );
    unsubs.push(
      onValue(
        legacyQuery,
        (snap) => {
          ownLegacyList = snap.exists()
            ? tagPostsFromSnapshot(snap.val(), 'legacy', viewerUid)
            : [];
          emit();
        },
        () => {
          ownLegacyList = [];
          emit();
        },
      ),
    );

    // 5. Accepted friends list -> dynamically subscribe ONLY to accepted friends' userFriendPosts
    unsubs.push(
      onValue(
        ref(db, `friends/${viewerUid}`),
        (snap) => {
          const nextFriends = snap.exists()
            ? Object.values(snap.val() as Record<string, RealtimeFriend>)
                .map((f) => f?.friendUid)
                .filter((id): id is string => Boolean(id && id !== viewerUid))
            : [];
          const nextSet = new Set(nextFriends);
          currentFriendUids = nextFriends;

          // Unsubscribe removed friends immediately so their friends-only posts disappear
          for (const [fUid, unsubFn] of friendUnsubs.entries()) {
            if (!nextSet.has(fUid)) {
              unsubFn();
              friendUnsubs.delete(fUid);
              friendPostsMap.delete(fUid);
            }
          }

          // Subscribe newly accepted friends
          for (const fUid of nextFriends) {
            if (friendUnsubs.has(fUid)) continue;
            const unsubFn = onValue(
              ref(db, `userFriendPosts/${fUid}`),
              (fSnap) => {
                friendPostsMap.set(
                  fUid,
                  fSnap.exists() ? tagPostsFromSnapshot(fSnap.val(), 'friends', fUid) : [],
                );
                emit();
              },
              () => {
                friendPostsMap.delete(fUid);
                emit();
              },
            );
            friendUnsubs.set(fUid, unsubFn);
          }

          emit();
        },
        () => {
          emit();
        },
      ),
    );
  }

  return () => {
    disposed = true;
    for (const u of unsubs) u();
    for (const u of friendUnsubs.values()) u();
    friendUnsubs.clear();
  };
}

export async function fetchAuthorizedAuthorPosts(
  authorUid: string,
): Promise<RealtimePostRecord[]> {
  const db = getRtdb();
  if (!db || !authorUid) return [];

  const readPublic = async () => {
    const q = query(ref(db, 'publicPosts'), orderByChild('authorId'), equalTo(authorUid));
    try {
      const snap = await get(q);
      return snap.exists() ? tagPostsFromSnapshot(snap.val(), 'public', authorUid) : [];
    } catch (err) {
      if (isMissingIndexError(err)) {
        const snap = await get(ref(db, 'publicPosts'));
        return snap.exists() ? tagPostsFromSnapshot(snap.val(), 'public', authorUid) : [];
      }
      return [];
    }
  };

  const readFriends = async () => {
    try {
      const snap = await get(ref(db, `userFriendPosts/${authorUid}`));
      return snap.exists() ? tagPostsFromSnapshot(snap.val(), 'friends', authorUid) : [];
    } catch {
      return [];
    }
  };

  const readPrivate = async () => {
    try {
      const snap = await get(ref(db, `userPrivatePosts/${authorUid}`));
      return snap.exists() ? tagPostsFromSnapshot(snap.val(), 'only_me', authorUid) : [];
    } catch {
      return [];
    }
  };

  const readLegacy = async () => {
    try {
      const q = query(ref(db, 'posts'), orderByChild('authorId'), equalTo(authorUid));
      const snap = await get(q);
      return snap.exists() ? tagPostsFromSnapshot(snap.val(), 'legacy', authorUid) : [];
    } catch {
      return [];
    }
  };

  const [pub, fr, priv, leg] = await Promise.all([
    readPublic(),
    readFriends(),
    readPrivate(),
    readLegacy(),
  ]);
  return mergeAndSortPosts([pub, fr, priv, leg]);
}

export function subscribeAuthorizedAuthorPosts(
  authorUid: string,
  onPosts: (posts: RealtimePostRecord[]) => void,
  onError?: (err: unknown) => void,
): () => void {
  const db = getRtdb();
  if (!db || !authorUid) {
    onPosts([]);
    return () => {};
  }

  let disposed = false;
  let pubList: RealtimePostRecord[] = [];
  let frList: RealtimePostRecord[] = [];
  let privList: RealtimePostRecord[] = [];
  let legList: RealtimePostRecord[] = [];
  let fallbackPubUnsub: (() => void) | null = null;

  const emit = () => {
    if (disposed) return;
    onPosts(mergeAndSortPosts([pubList, frList, privList, legList]));
  };

  const pubQuery = query(ref(db, 'publicPosts'), orderByChild('authorId'), equalTo(authorUid));
  const unsubPub = onValue(
    pubQuery,
    (snap) => {
      pubList = snap.exists() ? tagPostsFromSnapshot(snap.val(), 'public', authorUid) : [];
      emit();
    },
    (err) => {
      if (disposed) return;
      if (isMissingIndexError(err) && !fallbackPubUnsub) {
        fallbackPubUnsub = onValue(
          ref(db, 'publicPosts'),
          (snap) => {
            pubList = snap.exists() ? tagPostsFromSnapshot(snap.val(), 'public', authorUid) : [];
            emit();
          },
          (fallbackErr) => onError?.(fallbackErr),
        );
        return;
      }
      onError?.(err);
    },
  );

  const unsubFr = onValue(
    ref(db, `userFriendPosts/${authorUid}`),
    (snap) => {
      frList = snap.exists() ? tagPostsFromSnapshot(snap.val(), 'friends', authorUid) : [];
      emit();
    },
    () => {
      frList = [];
      emit();
    },
  );

  const unsubPriv = onValue(
    ref(db, `userPrivatePosts/${authorUid}`),
    (snap) => {
      privList = snap.exists() ? tagPostsFromSnapshot(snap.val(), 'only_me', authorUid) : [];
      emit();
    },
    () => {
      privList = [];
      emit();
    },
  );

  const legQuery = query(ref(db, 'posts'), orderByChild('authorId'), equalTo(authorUid));
  const unsubLeg = onValue(
    legQuery,
    (snap) => {
      legList = snap.exists() ? tagPostsFromSnapshot(snap.val(), 'legacy', authorUid) : [];
      emit();
    },
    () => {
      legList = [];
      emit();
    },
  );

  return () => {
    disposed = true;
    unsubPub();
    if (fallbackPubUnsub) fallbackPubUnsub();
    unsubFr();
    unsubPriv();
    unsubLeg();
  };
}

/**
 * Fetches posts for viewing another user's profile (or own profile modal),
 * strictly requesting only the buckets the viewer is authorized to read.
 */
export async function fetchAuthorizedPostsForUser(
  targetUid: string,
  viewerUid: string | null,
  isAcceptedFriend: boolean,
): Promise<RealtimePostRecord[]> {
  if (!targetUid) return [];
  if (viewerUid && viewerUid === targetUid) {
    return fetchAuthorizedAuthorPosts(targetUid);
  }

  const db = getRtdb();
  if (!db) return [];

  const readPublic = async () => {
    const q = query(ref(db, 'publicPosts'), orderByChild('authorId'), equalTo(targetUid));
    try {
      const snap = await get(q);
      return snap.exists() ? tagPostsFromSnapshot(snap.val(), 'public', targetUid) : [];
    } catch (err) {
      if (isMissingIndexError(err)) {
        const snap = await get(ref(db, 'publicPosts'));
        return snap.exists() ? tagPostsFromSnapshot(snap.val(), 'public', targetUid) : [];
      }
      return [];
    }
  };

  if (!viewerUid || !isAcceptedFriend) {
    return mergeAndSortPosts([await readPublic()]);
  }

  const readFriends = async () => {
    try {
      const snap = await get(ref(db, `userFriendPosts/${targetUid}`));
      return snap.exists() ? tagPostsFromSnapshot(snap.val(), 'friends', targetUid) : [];
    } catch {
      return [];
    }
  };

  const [pub, fr] = await Promise.all([readPublic(), readFriends()]);
  return mergeAndSortPosts([pub, fr]);
}

export async function isRealtimeFriend(myUid: string, otherUid: string): Promise<boolean> {
  const db = getRtdb();
  if (!db || !myUid || !otherUid || myUid === otherUid) return false;
  try {
    const snap = await get(ref(db, `friends/${myUid}/${otherUid}`));
    return snap.exists();
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------
// User Profile Photos, Cover Photos, Visibility & Mutual Friends
// ---------------------------------------------------------------------------

async function compressProfileImage(
  file: File,
  maxDim: number,
  targetBytes: number,
): Promise<Blob> {
  if (file.type === 'image/gif') {
    if (file.size <= Math.min(targetBytes, MAX_RTDB_PHOTO_BYTES)) return file;
    throw new Error('This GIF is too large. Please choose a smaller image (under 1 MB).');
  }

  const presets: Array<{ dim: number; quality: number; type: 'image/webp' | 'image/jpeg' }> = [
    { dim: maxDim, quality: 0.82, type: 'image/webp' },
    { dim: Math.round(maxDim * 0.8), quality: 0.74, type: 'image/webp' },
    { dim: Math.round(maxDim * 0.65), quality: 0.68, type: 'image/jpeg' },
    { dim: Math.round(maxDim * 0.5), quality: 0.6, type: 'image/jpeg' },
  ];

  const bitmapUrl = URL.createObjectURL(file);
  let bestBlob: Blob | null = null;
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Could not read the selected image.'));
      el.src = bitmapUrl;
    });

    for (const preset of presets) {
      let width = img.naturalWidth || img.width;
      let height = img.naturalHeight || img.height;
      if (width > height && width > preset.dim) {
        height = Math.max(1, Math.round((height * preset.dim) / width));
        width = preset.dim;
      } else if (height >= width && height > preset.dim) {
        width = Math.max(1, Math.round((width * preset.dim) / height));
        height = preset.dim;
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

      if (candidate && candidate.size > 0) {
        if (!bestBlob || candidate.size < bestBlob.size) {
          bestBlob = candidate;
        }
        if (candidate.size <= targetBytes) {
          return candidate;
        }
      }
    }
  } finally {
    URL.revokeObjectURL(bitmapUrl);
  }

  const finalBlob = bestBlob || file;
  if (finalBlob.size > MAX_RTDB_PHOTO_BYTES) {
    throw new Error('This image is too large to upload. Please choose a smaller photo.');
  }
  return finalBlob;
}

export async function uploadUserAvatar(
  uid: string,
  file: File,
): Promise<{ version: number; mimeType: string; size: number }> {
  const db = getRtdb();
  if (!db) throw new Error('Database is not configured.');
  if (!uid) throw new Error('You must be signed in to upload a profile photo.');

  const compressed = await compressProfileImage(file, 480, 260_000);
  const { chunks, originalSize, mimeType } = await blobToBase64Chunks(compressed);
  if (chunks.length > 10) {
    throw new Error('Profile photo is too large. Please choose a smaller image.');
  }

  const now = Date.now();
  const chunksMap: Record<string, string> = {};
  chunks.forEach((chunk, index) => {
    chunksMap[String(index)] = chunk;
  });

  const mediaRecord: RealtimeUserMediaRecord & { chunks: Record<string, string> } = {
    mimeType:
      mimeType === 'image/jpeg' || mimeType === 'image/png' || mimeType === 'image/gif'
        ? mimeType
        : 'image/webp',
    size: originalSize,
    chunkCount: chunks.length,
    version: now,
    updatedAt: now,
    chunks: chunksMap,
  };

  await update(ref(db), {
    [`userAvatars/${uid}`]: mediaRecord,
    [`users/${uid}/hasAvatar`]: true,
    [`users/${uid}/avatarVersion`]: now,
    [`users/${uid}/updatedAt`]: now,
  });

  return { version: now, mimeType: mediaRecord.mimeType, size: originalSize };
}

export async function removeUserAvatar(uid: string): Promise<void> {
  const db = getRtdb();
  if (!db || !uid) return;
  const now = Date.now();
  await update(ref(db), {
    [`userAvatars/${uid}`]: null,
    [`users/${uid}/hasAvatar`]: false,
    [`users/${uid}/avatarVersion`]: now,
    [`users/${uid}/photoURL`]: '',
    [`users/${uid}/updatedAt`]: now,
  });
}

export async function downloadUserAvatarBlob(
  uid: string,
): Promise<{ blob: Blob; version: number } | null> {
  const db = getRtdb();
  if (!db || !uid) return null;
  try {
    const snap = await get(ref(db, `userAvatars/${uid}`));
    if (!snap.exists()) return null;
    const data = snap.val() as RealtimeUserMediaRecord & { chunks?: Record<string, string> | string[] };
    const count = Number(data?.chunkCount || 0);
    if (!data?.chunks || count < 1) return null;
    const list: string[] = [];
    for (let i = 0; i < count; i += 1) {
      const piece = Array.isArray(data.chunks) ? data.chunks[i] : data.chunks[String(i)];
      if (typeof piece !== 'string') return null;
      list.push(piece);
    }
    const blob = base64ChunksToBlob(list, data.mimeType || 'image/webp');
    return { blob, version: Number(data.version || data.updatedAt || 0) };
  } catch {
    return null;
  }
}

export async function uploadUserCover(
  uid: string,
  file: File,
): Promise<{ version: number; mimeType: string; size: number }> {
  const db = getRtdb();
  if (!db) throw new Error('Database is not configured.');
  if (!uid) throw new Error('You must be signed in to upload a cover photo.');

  const compressed = await compressProfileImage(file, 1280, 620_000);
  const { chunks, originalSize, mimeType } = await blobToBase64Chunks(compressed);
  if (chunks.length > 10) {
    throw new Error('Cover photo is too large. Please choose a smaller image.');
  }

  const now = Date.now();
  const chunksMap: Record<string, string> = {};
  chunks.forEach((chunk, index) => {
    chunksMap[String(index)] = chunk;
  });

  const mediaRecord: RealtimeUserMediaRecord & { chunks: Record<string, string> } = {
    mimeType:
      mimeType === 'image/jpeg' || mimeType === 'image/png' || mimeType === 'image/gif'
        ? mimeType
        : 'image/webp',
    size: originalSize,
    chunkCount: chunks.length,
    version: now,
    updatedAt: now,
    chunks: chunksMap,
  };

  await update(ref(db), {
    [`userCovers/${uid}`]: mediaRecord,
    [`users/${uid}/hasCover`]: true,
    [`users/${uid}/coverVersion`]: now,
    [`users/${uid}/updatedAt`]: now,
  });

  return { version: now, mimeType: mediaRecord.mimeType, size: originalSize };
}

export async function removeUserCover(uid: string): Promise<void> {
  const db = getRtdb();
  if (!db || !uid) return;
  const now = Date.now();
  await update(ref(db), {
    [`userCovers/${uid}`]: null,
    [`users/${uid}/hasCover`]: false,
    [`users/${uid}/coverVersion`]: now,
    [`users/${uid}/updatedAt`]: now,
  });
}

export async function downloadUserCoverBlob(
  uid: string,
): Promise<{ blob: Blob; version: number } | null> {
  const db = getRtdb();
  if (!db || !uid) return null;
  try {
    const snap = await get(ref(db, `userCovers/${uid}`));
    if (!snap.exists()) return null;
    const data = snap.val() as RealtimeUserMediaRecord & { chunks?: Record<string, string> | string[] };
    const count = Number(data?.chunkCount || 0);
    if (!data?.chunks || count < 1) return null;
    const list: string[] = [];
    for (let i = 0; i < count; i += 1) {
      const piece = Array.isArray(data.chunks) ? data.chunks[i] : data.chunks[String(i)];
      if (typeof piece !== 'string') return null;
      list.push(piece);
    }
    const blob = base64ChunksToBlob(list, data.mimeType || 'image/webp');
    return { blob, version: Number(data.version || data.updatedAt || 0) };
  } catch {
    return null;
  }
}

export async function updateRealtimeUserProfileVisibility(
  uid: string,
  profileVisibility: ProfileVisibility,
): Promise<void> {
  const db = getRtdb();
  if (!db || !uid) return;
  const now = Date.now();
  const [userSnap, detailsSnap] = await Promise.all([
    get(ref(db, `users/${uid}`)).catch(() => null),
    get(ref(db, `userProfileDetails/${uid}`)).catch(() => null),
  ]);
  const existingUser = userSnap?.exists() ? (userSnap.val() as RealtimeUserProfile) : null;
  const existingDetails = detailsSnap?.exists()
    ? (detailsSnap.val() as RealtimeUserProfileDetails)
    : null;

  const savedBio = (existingDetails?.bio ?? existingUser?.bio ?? '').trim().slice(0, 320);
  const savedLocation = (existingDetails?.location ?? existingUser?.location ?? '')
    .trim()
    .slice(0, 80);

  const updates: Record<string, unknown> = {
    [`users/${uid}/profileVisibility`]: profileVisibility,
    [`users/${uid}/updatedAt`]: now,
    [`userProfileDetails/${uid}`]: {
      bio: savedBio,
      location: savedLocation,
      updatedAt: now,
    },
  };

  if (profileVisibility === 'public') {
    updates[`users/${uid}/bio`] = savedBio;
    updates[`users/${uid}/location`] = savedLocation || null;
  } else {
    updates[`users/${uid}/bio`] = '';
    updates[`users/${uid}/location`] = null;
  }

  await update(ref(db), updates);
}

export async function updateRealtimeUserAllowFriendRequests(
  uid: string,
  allowFriendRequests: boolean,
): Promise<void> {
  const db = getRtdb();
  if (!db || !uid) return;
  await update(ref(db, `users/${uid}`), {
    allowFriendRequests,
    updatedAt: Date.now(),
  });
}

export async function updateRealtimeUserScreenshotProtection(
  uid: string,
  screenshotProtection: boolean,
): Promise<void> {
  const db = getRtdb();
  if (!db) throw new Error('Database is not configured.');
  if (!uid) throw new Error('Please sign in to save this setting.');
  await update(ref(db, `users/${uid}`), {
    screenshotProtection: Boolean(screenshotProtection),
    updatedAt: Date.now(),
  });
}

export async function fetchRealtimeUserPrivacySettings(uid: string): Promise<{
  postPrivacy: PostPrivacy | null;
  profileVisibility: ProfileVisibility | null;
  allowFriendRequests: boolean | null;
  screenshotProtection: boolean | null;
}> {
  const db = getRtdb();
  if (!db || !uid) {
    return {
      postPrivacy: null,
      profileVisibility: null,
      allowFriendRequests: null,
      screenshotProtection: null,
    };
  }
  try {
    const [postSnap, visSnap, reqSnap, shotSnap] = await Promise.all([
      get(ref(db, `users/${uid}/postPrivacy`)),
      get(ref(db, `users/${uid}/profileVisibility`)),
      get(ref(db, `users/${uid}/allowFriendRequests`)),
      get(ref(db, `users/${uid}/screenshotProtection`)),
    ]);
    const pp = postSnap.val();
    const pv = visSnap.val();
    const ar = reqSnap.val();
    const sp = shotSnap.val();
    return {
      postPrivacy: pp === 'public' || pp === 'friends' || pp === 'only_me' ? pp : null,
      profileVisibility: pv === 'public' || pv === 'friends' || pv === 'private' ? pv : null,
      allowFriendRequests: typeof ar === 'boolean' ? ar : null,
      screenshotProtection: typeof sp === 'boolean' ? sp : null,
    };
  } catch {
    return {
      postPrivacy: null,
      profileVisibility: null,
      allowFriendRequests: null,
      screenshotProtection: null,
    };
  }
}

export async function saveRealtimeNotificationSettings(
  uid: string,
  prefs: NotificationSettingsRecord,
): Promise<void> {
  const db = getRtdb();
  if (!db) throw new Error('Database is not configured.');
  if (!uid) throw new Error('Please sign in to save notification settings.');
  await set(ref(db, `userNotificationSettings/${uid}`), {
    pushEnabled: Boolean(prefs.pushEnabled),
    messageNotifications: Boolean(prefs.messageNotifications),
    callNotifications: Boolean(prefs.callNotifications),
    soundEnabled: Boolean(prefs.soundEnabled),
    updatedAt: typeof prefs.updatedAt === 'number' ? prefs.updatedAt : Date.now(),
  });
}

export async function fetchRealtimeNotificationSettings(
  uid: string,
): Promise<NotificationSettingsRecord | null> {
  const db = getRtdb();
  if (!db || !uid) return null;
  try {
    const snap = await get(ref(db, `userNotificationSettings/${uid}`));
    if (!snap.exists()) return null;
    const val = snap.val() as Partial<NotificationSettingsRecord>;
    if (
      typeof val.pushEnabled !== 'boolean' ||
      typeof val.messageNotifications !== 'boolean' ||
      typeof val.callNotifications !== 'boolean' ||
      typeof val.soundEnabled !== 'boolean'
    ) {
      return null;
    }
    return {
      pushEnabled: val.pushEnabled,
      messageNotifications: val.messageNotifications,
      callNotifications: val.callNotifications,
      soundEnabled: val.soundEnabled,
      updatedAt: typeof val.updatedAt === 'number' ? val.updatedAt : Date.now(),
    };
  } catch {
    return null;
  }
}

export async function saveRealtimePushSubscription(
  uid: string,
  sub: PushSubscriptionRef,
): Promise<void> {
  const db = getRtdb();
  if (!db || !uid || !sub.id) return;
  await set(ref(db, `userPushSubscriptions/${uid}/${sub.id}`), sub);
}

export async function removeRealtimePushSubscription(
  uid: string,
  subId: string,
): Promise<void> {
  const db = getRtdb();
  if (!db || !uid || !subId) return;
  await remove(ref(db, `userPushSubscriptions/${uid}/${subId}`));
}

export async function writeRealtimeNotificationEvent(
  event: NotificationEventRecord,
): Promise<void> {
  const db = getRtdb();
  if (!db || !event.recipientUid || !event.id) return;
  const payload: Record<string, unknown> = {
    id: event.id,
    type: event.type,
    senderUid: event.senderUid,
    recipientUid: event.recipientUid,
    createdAt: event.createdAt || Date.now(),
  };
  if (event.convId) payload.convId = event.convId;
  if (event.callId) payload.callId = event.callId;
  await set(ref(db, `notificationEvents/${event.recipientUid}/${event.id}`), payload);
}

export async function getRealtimeUserProfileDetails(
  uid: string,
): Promise<RealtimeUserProfileDetails | null> {
  const db = getRtdb();
  if (!db || !uid) return null;
  try {
    const snap = await get(ref(db, `userProfileDetails/${uid}`));
    return snap.exists() ? (snap.val() as RealtimeUserProfileDetails) : null;
  } catch {
    return null;
  }
}

export async function getMutualFriendUids(
  myUid: string,
  targetUid: string,
  myFriendUids: string[],
): Promise<string[]> {
  const db = getRtdb();
  if (!db || !myUid || !targetUid || myUid === targetUid || myFriendUids.length === 0) {
    return [];
  }
  const candidates = myFriendUids.filter((id) => id && id !== myUid && id !== targetUid).slice(0, 40);
  const results = await Promise.all(
    candidates.map(async (fUid) => {
      try {
        const snap = await get(ref(db, `friends/${targetUid}/${fUid}`));
        return snap.exists() ? fUid : null;
      } catch {
        return null;
      }
    }),
  );
  return results.filter((id): id is string => Boolean(id));
}

// ---------------------------------------------------------------------------
// Personal Music Library (Settings -> Music)
// ---------------------------------------------------------------------------

export function subscribeUserMusic(
  uid: string,
  onUpdate: (tracks: UserMusicTrack[]) => void,
  onError?: (err: unknown) => void,
): () => void {
  const db = getRtdb();
  if (!db || !uid) {
    onUpdate([]);
    return () => {};
  }
  const musicRef = ref(db, `userMusic/${uid}`);
  return onValue(
    musicRef,
    (snapshot) => {
      if (!snapshot.exists()) {
        onUpdate([]);
        return;
      }
      const raw = snapshot.val() as Record<string, Partial<UserMusicTrack>>;
      const tracks: UserMusicTrack[] = [];
      for (const [id, entry] of Object.entries(raw)) {
        if (!entry || typeof entry !== 'object') continue;
        if (!entry.downloadUrl || !entry.storagePath || !entry.title) continue;
        tracks.push({
          id: entry.id || id,
          ownerUid: entry.ownerUid || uid,
          title: String(entry.title).slice(0, 120),
          artist: entry.artist ? String(entry.artist).slice(0, 120) : '',
          downloadUrl: String(entry.downloadUrl),
          storagePath: String(entry.storagePath),
          mimeType: String(entry.mimeType || 'audio/mpeg'),
          size: Number(entry.size || 0),
          durationSec:
            typeof entry.durationSec === 'number' && Number.isFinite(entry.durationSec)
              ? Math.max(0, entry.durationSec)
              : 0,
          createdAt: Number(entry.createdAt || 0),
          updatedAt: Number(entry.updatedAt || entry.createdAt || 0),
        });
      }
      tracks.sort((a, b) => b.createdAt - a.createdAt);
      onUpdate(tracks);
    },
    (err) => {
      onError?.(err);
    },
  );
}

export async function saveUserMusicTrack(track: UserMusicTrack): Promise<void> {
  const db = getRtdb();
  if (!db) throw new Error('Database is not configured.');
  if (!track.ownerUid || !track.id) {
    throw new Error('Invalid music track data.');
  }
  const record: UserMusicTrack = {
    id: track.id,
    ownerUid: track.ownerUid,
    title: track.title.trim().slice(0, 120),
    artist: (track.artist || '').trim().slice(0, 120),
    downloadUrl: track.downloadUrl,
    storagePath: track.storagePath,
    mimeType: track.mimeType.slice(0, 80),
    size: track.size,
    durationSec:
      typeof track.durationSec === 'number' && Number.isFinite(track.durationSec)
        ? Math.min(Math.max(0, track.durationSec), 14400)
        : 0,
    createdAt: track.createdAt,
    updatedAt: track.updatedAt,
  };
  await set(ref(db, `userMusic/${track.ownerUid}/${track.id}`), record);
}

export async function deleteUserMusicTrack(uid: string, trackId: string): Promise<void> {
  const db = getRtdb();
  if (!db || !uid || !trackId) return;
  await remove(ref(db, `userMusic/${uid}/${trackId}`));
}
