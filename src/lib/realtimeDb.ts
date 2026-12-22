import { getApp, getApps, initializeApp, type FirebaseApp } from 'firebase/app';
import {
  get,
  getDatabase,
  onValue,
  ref,
  remove,
  update,
  type Database,
} from 'firebase/database';
import { firebaseConfig } from './firebaseConfig.ts';
import { decryptChunkedBlob } from './mediaCrypto.ts';
import type {
  RealtimeConversationMeta,
  RealtimeFriend,
  RealtimeFriendRequest,
  RealtimeMessageRecord,
  RealtimePendingInboxItem,
  RealtimeUserProfile,
} from './types.ts';

let cachedApp: FirebaseApp | null = null;
let cachedDb: Database | null = null;

function getRtdb(): Database | null {
  if (!firebaseConfig.databaseURL || !firebaseConfig.projectId) return null;
  if (!cachedApp) {
    cachedApp = getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);
  }
  if (!cachedDb) {
    cachedDb = getDatabase(cachedApp, firebaseConfig.databaseURL);
  }
  return cachedDb;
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

export async function upsertRealtimeUserProfile(params: {
  uid: string;
  displayName: string;
  username: string;
  bio: string;
  photoURL?: string;
}): Promise<RealtimeUserProfile> {
  const db = getRtdb();
  if (!db) throw new Error('Messaging service is not configured.');

  const safeDisplayName = params.displayName.trim().slice(0, 60) || 'Member';
  const baseUsername = sanitizeUsernameCandidate(params.username, params.uid);

  const userRef = ref(db, `users/${params.uid}`);
  const existingSnap = await get(userRef);
  const existing = existingSnap.exists() ? (existingSnap.val() as RealtimeUserProfile) : null;

  let finalUsername = baseUsername;

  // Claim unique username cleanly; if taken by another user, append a short uid suffix
  const candidateSnap = await get(ref(db, `usernames/${finalUsername}`));
  if (candidateSnap.exists() && candidateSnap.val() !== params.uid) {
    const suffix = params.uid.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 5);
    finalUsername = `${baseUsername.slice(0, 24)}_${suffix}`;
  }

  const record: RealtimeUserProfile = {
    uid: params.uid,
    displayName: safeDisplayName,
    username: finalUsername,
    searchName: safeDisplayName.toLowerCase(),
    bio: (params.bio || '').trim().slice(0, 320),
    photoURL: safeHttpsPhoto(params.photoURL ?? existing?.photoURL ?? ''),
    updatedAt: Date.now(),
  };

  const updates: Record<string, unknown> = {
    [`users/${params.uid}`]: record,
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

  const [existingFriendSnap, existingOutSnap, existingInSnap] = await Promise.all([
    get(ref(db, `friends/${fromUid}/${toUid}`)),
    get(ref(db, `sentFriendRequests/${fromUid}/${toUid}`)),
    get(ref(db, `friendRequests/${fromUid}/${toUid}`)),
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

  // Sequential upload so interrupted connections can retry cleanly without partial commit
  for (let i = 0; i < chunks.length; i += 1) {
    let lastErr: unknown = null;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        await update(ref(db, `conversations/${convId}/mediaPayloads/${msgId}/chunks`), {
          [String(i)]: chunks[i],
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
    throw new Error('Media payload metadata is incomplete.');
  }

  const snap = await get(
    ref(db, `conversations/${record.conversationId}/mediaPayloads/${record.id}/chunks`),
  );
  if (!snap.exists()) {
    throw new Error('Media payload is not available yet.');
  }

  const rawMap = snap.val() as Record<string, string>;
  const ordered: string[] = [];
  for (let i = 0; i < record.mediaChunks; i += 1) {
    const piece = rawMap[String(i)];
    if (typeof piece !== 'string' || piece.length === 0) {
      throw new Error('Media download was interrupted. Will retry.');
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
