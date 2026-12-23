import {
  get,
  onValue,
  ref,
  remove,
  set,
  update,
  type Database,
} from 'firebase/database';
import { getSharedRtdb } from './firebaseRtdb.ts';
import {
  base64ChunksToBlob,
  blobToBase64Chunks,
  compressPhotoForRelay,
  MAX_RTDB_VOICE_BYTES,
} from './mediaCrypto.ts';
import type {
  GroupJoinRequestRecord,
  GroupMemberRecord,
  GroupMessageRecord,
  GroupMetaRecord,
  GroupPrivacy,
  GroupRecord,
  GroupRole,
  MessageType,
  UserGroupEntry,
} from './types.ts';
import { buildLinkPreview, extractFirstSafeUrl, sanitizeSafeHttpUrl } from './validation.ts';

function getRtdb(): Database | null {
  return getSharedRtdb();
}

function makeId(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}_${crypto.randomUUID().replace(/-/g, '')}`;
  }
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

function safeHttpsPhoto(url?: string | null): string {
  if (!url) return '';
  const trimmed = url.trim();
  return /^https:\/\/.+/i.test(trimmed) ? trimmed : '';
}

function summarizeGroupMsg(msg: {
  type: MessageType;
  text: string;
  linkHost: string | null;
  deletedForEveryone?: boolean;
}): string {
  if (msg.deletedForEveryone) return 'This message was deleted';
  if (msg.type === 'photo') return msg.text || 'Photo';
  if (msg.type === 'voice') return 'Voice message';
  if (msg.type === 'link') return msg.linkHost || msg.text || 'Link';
  return msg.text || 'Message';
}

export async function createGroup(params: {
  creatorId: string;
  name: string;
  description: string;
  privacy: GroupPrivacy;
  requireApproval: boolean;
  photoFile?: File | null;
  memberUids: string[];
}): Promise<GroupRecord> {
  const db = getRtdb();
  if (!db) throw new Error('Database is not configured.');

  const cleanName = params.name.trim().slice(0, 80);
  if (!cleanName) throw new Error('Enter a group name.');
  const cleanDesc = params.description.trim().slice(0, 500);
  const requireApproval = params.privacy === 'public' ? Boolean(params.requireApproval) : true;
  const groupId = makeId('grp');
  const now = Date.now();

  const uniqueFriends = Array.from(
    new Set(params.memberUids.filter((uid) => uid && uid !== params.creatorId)),
  );

  let photoChunks: string[] = [];
  let photoMimeType: string | null = null;
  if (params.photoFile) {
    const compressed = await compressPhotoForRelay(params.photoFile);
    const encoded = await blobToBase64Chunks(compressed);
    photoChunks = encoded.chunks;
    photoMimeType = encoded.mimeType;
  }

  const groupRecord: GroupRecord = {
    id: groupId,
    name: cleanName,
    description: cleanDesc,
    privacy: params.privacy,
    requireApproval,
    hasPhoto: photoChunks.length > 0,
    photoMimeType: photoChunks.length > 0 ? photoMimeType : null,
    photoChunks: photoChunks.length > 0 ? photoChunks.length : null,
    memberCount: 1 + uniqueFriends.length,
    creatorId: params.creatorId,
    createdAt: now,
    updatedAt: now,
  };

  // Step 1: Write main group record (and public discovery entry if Public)
  await set(ref(db, `groups/${groupId}`), groupRecord);
  if (params.privacy === 'public') {
    await set(ref(db, `publicGroups/${groupId}`), {
      id: groupId,
      name: cleanName,
      description: cleanDesc,
      privacy: 'public',
      requireApproval,
      hasPhoto: groupRecord.hasPhoto,
      memberCount: groupRecord.memberCount,
      creatorId: params.creatorId,
      createdAt: now,
      updatedAt: now,
    });
  }

  // Step 2: Upload optional group photo chunks
  for (let i = 0; i < photoChunks.length; i += 1) {
    await update(ref(db, `groupPhotos/${groupId}/chunks`), {
      [String(i)]: photoChunks[i],
    });
  }

  // Step 3: Add creator as Group Admin
  const creatorMember: GroupMemberRecord = {
    uid: params.creatorId,
    role: 'admin',
    joinedAt: now,
    addedBy: params.creatorId,
  };
  await set(ref(db, `groupMembers/${groupId}/${params.creatorId}`), creatorMember);
  await set(ref(db, `userGroups/${params.creatorId}/${groupId}`), {
    groupId,
    name: cleanName,
    privacy: params.privacy,
    role: 'admin',
    joinedAt: now,
  } satisfies UserGroupEntry);

  // Step 4: Add selected accepted friends as regular members
  for (const uid of uniqueFriends) {
    const member: GroupMemberRecord = {
      uid,
      role: 'member',
      joinedAt: now,
      addedBy: params.creatorId,
    };
    await set(ref(db, `groupMembers/${groupId}/${uid}`), member).catch(() => {});
    await set(ref(db, `userGroups/${uid}/${groupId}`), {
      groupId,
      name: cleanName,
      privacy: params.privacy,
      role: 'member',
      joinedAt: now,
    } satisfies UserGroupEntry).catch(() => {});
  }

  await set(ref(db, `groupMeta/${groupId}`), {
    lastMessageText: 'Group created',
    lastMessageType: 'text',
    lastMessageAt: now,
    lastSenderName: '',
  } satisfies GroupMetaRecord).catch(() => {});

  return groupRecord;
}

export async function updateGroupInfo(params: {
  groupId: string;
  name: string;
  description: string;
  privacy: GroupPrivacy;
  requireApproval: boolean;
  memberUids?: string[];
}): Promise<void> {
  const db = getRtdb();
  if (!db) throw new Error('Database is not configured.');
  const cleanName = params.name.trim().slice(0, 80);
  if (!cleanName) throw new Error('Group name cannot be empty.');
  const cleanDesc = params.description.trim().slice(0, 500);
  const now = Date.now();
  const requireApproval = params.privacy === 'public' ? Boolean(params.requireApproval) : true;

  await update(ref(db, `groups/${params.groupId}`), {
    name: cleanName,
    description: cleanDesc,
    requireApproval,
    updatedAt: now,
  });

  if (params.privacy === 'public') {
    await update(ref(db, `publicGroups/${params.groupId}`), {
      name: cleanName,
      description: cleanDesc,
      requireApproval,
      updatedAt: now,
    }).catch(() => {});
  }

  if (params.memberUids && params.memberUids.length > 0) {
    for (const uid of params.memberUids) {
      await update(ref(db, `userGroups/${uid}/${params.groupId}`), {
        name: cleanName,
      }).catch(() => {});
    }
  }
}

export async function updateGroupPhoto(params: {
  groupId: string;
  privacy: GroupPrivacy;
  photoFile: File;
}): Promise<void> {
  const db = getRtdb();
  if (!db) throw new Error('Database is not configured.');
  const compressed = await compressPhotoForRelay(params.photoFile);
  const encoded = await blobToBase64Chunks(compressed);

  await remove(ref(db, `groupPhotos/${params.groupId}/chunks`)).catch(() => {});
  for (let i = 0; i < encoded.chunks.length; i += 1) {
    await update(ref(db, `groupPhotos/${params.groupId}/chunks`), {
      [String(i)]: encoded.chunks[i],
    });
  }

  const now = Date.now();
  await update(ref(db, `groups/${params.groupId}`), {
    hasPhoto: true,
    photoMimeType: encoded.mimeType,
    photoChunks: encoded.chunks.length,
    updatedAt: now,
  });

  if (params.privacy === 'public') {
    await update(ref(db, `publicGroups/${params.groupId}`), {
      hasPhoto: true,
      updatedAt: now,
    }).catch(() => {});
  }
}

export async function downloadGroupPhotoBlob(group: {
  id: string;
  hasPhoto?: boolean;
  photoMimeType?: string | null;
  photoChunks?: number | null;
}): Promise<Blob | null> {
  const db = getRtdb();
  if (!db || !group.hasPhoto) return null;
  try {
    const snap = await get(ref(db, `groupPhotos/${group.id}/chunks`));
    if (!snap.exists()) return null;
    const rawVal = snap.val() as Record<string, string> | string[];
    const keys = Array.isArray(rawVal)
      ? rawVal.map((_, i) => String(i))
      : Object.keys(rawVal || {}).sort((a, b) => Number(a) - Number(b));
    const ordered: string[] = [];
    for (const k of keys) {
      const piece = Array.isArray(rawVal) ? rawVal[Number(k)] : rawVal?.[k];
      if (typeof piece === 'string' && piece.length > 0) ordered.push(piece);
    }
    if (ordered.length === 0) return null;
    return base64ChunksToBlob(ordered, group.photoMimeType || 'image/webp');
  } catch {
    return null;
  }
}

export async function deleteGroup(params: {
  groupId: string;
  privacy: GroupPrivacy;
  memberUids: string[];
}): Promise<void> {
  const db = getRtdb();
  if (!db) throw new Error('Database is not configured.');

  // Clean up userGroups entries while admin still exists in groupMembers
  for (const uid of params.memberUids) {
    await remove(ref(db, `userGroups/${uid}/${params.groupId}`)).catch(() => {});
  }
  await remove(ref(db, `groupJoinRequests/${params.groupId}`)).catch(() => {});
  await remove(ref(db, `groupMessageMedia/${params.groupId}`)).catch(() => {});
  await remove(ref(db, `groupMessages/${params.groupId}`)).catch(() => {});
  await remove(ref(db, `groupPhotos/${params.groupId}`)).catch(() => {});
  await remove(ref(db, `groupMeta/${params.groupId}`)).catch(() => {});
  if (params.privacy === 'public') {
    await remove(ref(db, `publicGroups/${params.groupId}`)).catch(() => {});
  }
  await remove(ref(db, `groups/${params.groupId}`)).catch(() => {});
  // Remove groupMembers last so admin rules remain valid during cleanup
  await remove(ref(db, `groupMembers/${params.groupId}`));
}

export function subscribeUserGroups(
  uid: string,
  onUpdate: (groups: UserGroupEntry[]) => void,
  onError?: (err: unknown) => void,
): () => void {
  const db = getRtdb();
  if (!db || !uid) {
    onUpdate([]);
    return () => {};
  }
  return onValue(
    ref(db, `userGroups/${uid}`),
    (snap) => {
      if (!snap.exists()) {
        onUpdate([]);
        return;
      }
      const raw = snap.val() as Record<string, UserGroupEntry>;
      const list = Object.values(raw || {}).filter((g) => Boolean(g && g.groupId));
      onUpdate(list);
    },
    (err) => onError?.(err),
  );
}

export function subscribePublicGroups(
  onUpdate: (groups: GroupRecord[]) => void,
  onError?: (err: unknown) => void,
): () => void {
  const db = getRtdb();
  if (!db) {
    onUpdate([]);
    return () => {};
  }
  return onValue(
    ref(db, 'publicGroups'),
    (snap) => {
      if (!snap.exists()) {
        onUpdate([]);
        return;
      }
      const raw = snap.val() as Record<string, GroupRecord>;
      const list = Object.values(raw || {})
        .filter((g) => Boolean(g && g.id && g.privacy === 'public'))
        .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
      onUpdate(list);
    },
    (err) => onError?.(err),
  );
}

export function subscribeGroup(
  groupId: string,
  onUpdate: (group: GroupRecord | null) => void,
  onError?: (err: unknown) => void,
): () => void {
  const db = getRtdb();
  if (!db || !groupId) {
    onUpdate(null);
    return () => {};
  }
  return onValue(
    ref(db, `groups/${groupId}`),
    (snap) => {
      onUpdate(snap.exists() ? (snap.val() as GroupRecord) : null);
    },
    (err) => onError?.(err),
  );
}

export function subscribeGroupMeta(
  groupId: string,
  onUpdate: (meta: GroupMetaRecord | null) => void,
): () => void {
  const db = getRtdb();
  if (!db || !groupId) {
    onUpdate(null);
    return () => {};
  }
  return onValue(
    ref(db, `groupMeta/${groupId}`),
    (snap) => {
      onUpdate(snap.exists() ? (snap.val() as GroupMetaRecord) : null);
    },
    () => onUpdate(null),
  );
}

export function subscribeGroupMembers(
  groupId: string,
  onUpdate: (members: GroupMemberRecord[]) => void,
): () => void {
  const db = getRtdb();
  if (!db || !groupId) {
    onUpdate([]);
    return () => {};
  }
  return onValue(
    ref(db, `groupMembers/${groupId}`),
    (snap) => {
      if (!snap.exists()) {
        onUpdate([]);
        return;
      }
      const raw = snap.val() as Record<string, GroupMemberRecord>;
      const list = Object.values(raw || {})
        .filter((m) => Boolean(m && m.uid))
        .sort((a, b) => {
          if (a.role !== b.role) return a.role === 'admin' ? -1 : 1;
          return (a.joinedAt || 0) - (b.joinedAt || 0);
        });
      onUpdate(list);
    },
    () => onUpdate([]),
  );
}

export function subscribeGroupJoinRequests(
  groupId: string,
  onUpdate: (requests: GroupJoinRequestRecord[]) => void,
): () => void {
  const db = getRtdb();
  if (!db || !groupId) {
    onUpdate([]);
    return () => {};
  }
  return onValue(
    ref(db, `groupJoinRequests/${groupId}`),
    (snap) => {
      if (!snap.exists()) {
        onUpdate([]);
        return;
      }
      const raw = snap.val() as Record<string, GroupJoinRequestRecord>;
      const list = Object.values(raw || {})
        .filter((r) => Boolean(r && r.uid && r.status === 'pending'))
        .sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
      onUpdate(list);
    },
    () => onUpdate([]),
  );
}

export function subscribeMyJoinRequest(
  groupId: string,
  uid: string,
  onUpdate: (req: GroupJoinRequestRecord | null) => void,
): () => void {
  const db = getRtdb();
  if (!db || !groupId || !uid) {
    onUpdate(null);
    return () => {};
  }
  return onValue(
    ref(db, `groupJoinRequests/${groupId}/${uid}`),
    (snap) => {
      onUpdate(snap.exists() ? (snap.val() as GroupJoinRequestRecord) : null);
    },
    () => onUpdate(null),
  );
}

async function syncGroupMemberCount(groupId: string, privacy: GroupPrivacy): Promise<void> {
  const db = getRtdb();
  if (!db) return;
  try {
    const snap = await get(ref(db, `groupMembers/${groupId}`));
    const count = snap.exists() ? Object.keys(snap.val() as Record<string, unknown>).length : 0;
    const now = Date.now();
    await update(ref(db, `groups/${groupId}`), { memberCount: count, updatedAt: now }).catch(
      () => {},
    );
    if (privacy === 'public') {
      await update(ref(db, `publicGroups/${groupId}`), { memberCount: count, updatedAt: now }).catch(
        () => {},
      );
    }
  } catch {
    // ignore if non-admin lacks write
  }
}

export async function addGroupMember(params: {
  group: GroupRecord;
  targetUid: string;
  addedByUid: string;
  role?: GroupRole;
}): Promise<void> {
  const db = getRtdb();
  if (!db) throw new Error('Database is not configured.');
  const now = Date.now();
  const role: GroupRole = params.role || 'member';
  await set(ref(db, `groupMembers/${params.group.id}/${params.targetUid}`), {
    uid: params.targetUid,
    role,
    joinedAt: now,
    addedBy: params.addedByUid,
  } satisfies GroupMemberRecord);
  await set(ref(db, `userGroups/${params.targetUid}/${params.group.id}`), {
    groupId: params.group.id,
    name: params.group.name,
    privacy: params.group.privacy,
    role,
    joinedAt: now,
  } satisfies UserGroupEntry);
  await syncGroupMemberCount(params.group.id, params.group.privacy);
}

export async function removeGroupMember(params: {
  group: GroupRecord;
  targetUid: string;
}): Promise<void> {
  const db = getRtdb();
  if (!db) throw new Error('Database is not configured.');
  await remove(ref(db, `userGroups/${params.targetUid}/${params.group.id}`)).catch(() => {});
  await remove(ref(db, `groupMembers/${params.group.id}/${params.targetUid}`));
  await syncGroupMemberCount(params.group.id, params.group.privacy);
}

export async function setGroupMemberRole(params: {
  groupId: string;
  targetUid: string;
  role: GroupRole;
}): Promise<void> {
  const db = getRtdb();
  if (!db) throw new Error('Database is not configured.');
  await update(ref(db, `groupMembers/${params.groupId}/${params.targetUid}`), {
    role: params.role,
  });
  await update(ref(db, `userGroups/${params.targetUid}/${params.groupId}`), {
    role: params.role,
  }).catch(() => {});
}

export async function joinPublicGroupDirectly(params: {
  group: GroupRecord;
  uid: string;
}): Promise<void> {
  const db = getRtdb();
  if (!db) throw new Error('Database is not configured.');
  if (params.group.privacy !== 'public' || params.group.requireApproval) {
    throw new Error('This group requires admin approval to join.');
  }
  const now = Date.now();
  await set(ref(db, `groupMembers/${params.group.id}/${params.uid}`), {
    uid: params.uid,
    role: 'member',
    joinedAt: now,
    addedBy: params.uid,
  } satisfies GroupMemberRecord);
  await set(ref(db, `userGroups/${params.uid}/${params.group.id}`), {
    groupId: params.group.id,
    name: params.group.name,
    privacy: 'public',
    role: 'member',
    joinedAt: now,
  } satisfies UserGroupEntry);
}

export async function requestToJoinPublicGroup(params: {
  groupId: string;
  uid: string;
  displayName: string;
  username: string;
}): Promise<void> {
  const db = getRtdb();
  if (!db) throw new Error('Database is not configured.');
  const now = Date.now();
  await set(ref(db, `groupJoinRequests/${params.groupId}/${params.uid}`), {
    uid: params.uid,
    groupId: params.groupId,
    displayName: params.displayName.trim().slice(0, 60) || 'Member',
    username: params.username.trim().slice(0, 40) || 'member',
    status: 'pending',
    createdAt: now,
    updatedAt: now,
  } satisfies GroupJoinRequestRecord);
}

export async function approveJoinRequest(params: {
  group: GroupRecord;
  request: GroupJoinRequestRecord;
  adminUid: string;
}): Promise<void> {
  const db = getRtdb();
  if (!db) throw new Error('Database is not configured.');
  await addGroupMember({
    group: params.group,
    targetUid: params.request.uid,
    addedByUid: params.adminUid,
    role: 'member',
  });
  await update(ref(db, `groupJoinRequests/${params.group.id}/${params.request.uid}`), {
    status: 'approved',
    updatedAt: Date.now(),
  });
}

export async function rejectJoinRequest(params: {
  groupId: string;
  targetUid: string;
}): Promise<void> {
  const db = getRtdb();
  if (!db) throw new Error('Database is not configured.');
  await update(ref(db, `groupJoinRequests/${params.groupId}/${params.targetUid}`), {
    status: 'rejected',
    updatedAt: Date.now(),
  });
}

export function subscribeGroupMessages(
  groupId: string,
  onUpdate: (messages: GroupMessageRecord[]) => void,
  onError?: (err: unknown) => void,
): () => void {
  const db = getRtdb();
  if (!db || !groupId) {
    onUpdate([]);
    return () => {};
  }
  return onValue(
    ref(db, `groupMessages/${groupId}`),
    (snap) => {
      if (!snap.exists()) {
        onUpdate([]);
        return;
      }
      const raw = snap.val() as Record<string, GroupMessageRecord>;
      const list = Object.values(raw || {})
        .filter((m) => Boolean(m && m.id && m.senderId))
        .sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
      onUpdate(list);
    },
    (err) => onError?.(err),
  );
}

export async function sendGroupMessage(params: {
  groupId: string;
  senderId: string;
  senderName: string;
  senderUsername: string;
  senderPhotoURL?: string | null;
  type: MessageType;
  text?: string;
  photoFile?: File | null;
  mediaBlobOverride?: Blob | null;
  linkRaw?: string;
  audioBlob?: Blob | null;
  audioDurationSec?: number | null;
  forwarded?: boolean;
  forwardedFrom?: string | null;
}): Promise<GroupMessageRecord> {
  const db = getRtdb();
  if (!db) throw new Error('Database is not configured.');

  const msgId = makeId('gmsg');
  let finalType: MessageType = params.type;
  let finalText = (params.text || '').trim().slice(0, 2000);
  let linkUrl: string | null = null;
  let linkHost: string | null = null;
  let linkTitle: string | null = null;
  let hasMedia = false;
  let mimeType: string | null = null;
  let mediaSize: number | null = null;
  let mediaChunksCount: number | null = null;

  if (params.type === 'photo') {
    let sourceBlob: Blob | null = params.mediaBlobOverride || null;
    if (!sourceBlob) {
      if (!params.photoFile) throw new Error('Choose a photo to send.');
      sourceBlob = await compressPhotoForRelay(params.photoFile);
    }
    const encoded = await blobToBase64Chunks(sourceBlob);
    for (let i = 0; i < encoded.chunks.length; i += 1) {
      await update(ref(db, `groupMessageMedia/${params.groupId}/${msgId}/chunks`), {
        [String(i)]: encoded.chunks[i],
      });
    }
    hasMedia = true;
    mimeType = encoded.mimeType;
    mediaSize = encoded.originalSize;
    mediaChunksCount = encoded.chunks.length;
  } else if (params.type === 'voice') {
    const audio = params.audioBlob || params.mediaBlobOverride;
    if (!audio || audio.size === 0) throw new Error('Record a voice message first.');
    if (audio.size > MAX_RTDB_VOICE_BYTES) {
      throw new Error('This voice message is too large (limit: 1.5 MB).');
    }
    const encoded = await blobToBase64Chunks(audio);
    for (let i = 0; i < encoded.chunks.length; i += 1) {
      await update(ref(db, `groupMessageMedia/${params.groupId}/${msgId}/chunks`), {
        [String(i)]: encoded.chunks[i],
      });
    }
    hasMedia = true;
    mimeType = encoded.mimeType || 'audio/webm';
    mediaSize = encoded.originalSize;
    mediaChunksCount = encoded.chunks.length;
  } else if (params.type === 'link') {
    const safe = sanitizeSafeHttpUrl(params.linkRaw || finalText);
    if (!safe) throw new Error('Enter a valid website link (http:// or https://).');
    linkUrl = safe;
    const preview = buildLinkPreview(safe);
    linkHost = preview.host;
    linkTitle = preview.title;
    if (!finalText) finalText = safe;
  } else {
    const detected = extractFirstSafeUrl(finalText);
    if (detected) {
      linkUrl = detected;
      const preview = buildLinkPreview(detected);
      linkHost = preview.host;
      linkTitle = preview.title;
      finalType = 'link';
    }
    if (!finalText) throw new Error('Type a message before sending.');
  }

  const now = Date.now();
  const record: GroupMessageRecord = {
    id: msgId,
    groupId: params.groupId,
    senderId: params.senderId,
    senderName: params.senderName.trim().slice(0, 60) || 'Member',
    senderUsername: params.senderUsername.trim().toLowerCase().slice(0, 40) || 'member',
    senderPhotoURL: safeHttpsPhoto(params.senderPhotoURL || ''),
    type: finalType,
    text: finalText,
    linkUrl,
    linkHost,
    linkTitle,
    hasMedia,
    mimeType,
    mediaSize,
    mediaChunks: mediaChunksCount,
    audioDurationSec:
      finalType === 'voice' && typeof params.audioDurationSec === 'number'
        ? Math.max(1, Math.round(params.audioDurationSec))
        : null,
    ...(params.forwarded ? { forwarded: true } : {}),
    ...(params.forwardedFrom ? { forwardedFrom: params.forwardedFrom.slice(0, 80) } : {}),
    createdAt: now,
  };

  await set(ref(db, `groupMessages/${params.groupId}/${msgId}`), record);
  await set(ref(db, `groupMeta/${params.groupId}`), {
    lastMessageText: summarizeGroupMsg(record).slice(0, 120),
    lastMessageType: finalType,
    lastMessageAt: now,
    lastSenderName: record.senderName,
  } satisfies GroupMetaRecord).catch(() => {});

  return record;
}

export async function downloadGroupMessageMediaBlob(
  msg: GroupMessageRecord,
): Promise<Blob | null> {
  const db = getRtdb();
  if (!db || !msg.hasMedia || !msg.mediaChunks || msg.deletedForEveryone) return null;
  try {
    const snap = await get(ref(db, `groupMessageMedia/${msg.groupId}/${msg.id}/chunks`));
    if (!snap.exists()) return null;
    const rawVal = snap.val() as Record<string, string> | string[];
    const ordered: string[] = [];
    for (let i = 0; i < msg.mediaChunks; i += 1) {
      const piece = Array.isArray(rawVal) ? rawVal[i] : rawVal?.[String(i)];
      if (typeof piece !== 'string' || piece.length === 0) return null;
      ordered.push(piece);
    }
    return base64ChunksToBlob(
      ordered,
      msg.mimeType || (msg.type === 'voice' ? 'audio/webm' : 'image/webp'),
    );
  } catch {
    return null;
  }
}

export async function deleteGroupMessageForEveryone(params: {
  groupId: string;
  msgId: string;
  deletedByUid: string;
  isLastMessage?: boolean;
}): Promise<void> {
  const db = getRtdb();
  if (!db) throw new Error('Database is not configured.');
  const deletedAt = Date.now();
  await update(ref(db, `groupMessages/${params.groupId}/${params.msgId}`), {
    text: '',
    linkUrl: null,
    linkHost: null,
    linkTitle: null,
    hasMedia: false,
    mimeType: null,
    mediaSize: null,
    mediaChunks: null,
    audioDurationSec: null,
    deletedForEveryone: true,
    deletedAt,
    deletedBy: params.deletedByUid,
  });
  await remove(ref(db, `groupMessageMedia/${params.groupId}/${params.msgId}`)).catch(() => {});
  if (params.isLastMessage) {
    await update(ref(db, `groupMeta/${params.groupId}`), {
      lastMessageText: 'This message was deleted',
    }).catch(() => {});
  }
}
