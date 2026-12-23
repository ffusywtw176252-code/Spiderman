import { broadcastUpdate } from './backgroundSync.ts';
import type {
  FriendshipStatus,
  LocalComment,
  LocalConversation,
  LocalConversationEntry,
  LocalFriendEntry,
  LocalFriendship,
  LocalMediaRecord,
  LocalMessage,
  LocalPost,
  LocalProfile,
  LocalSettings,
  MediaKind,
  MessageType,
  PostMusicAttachment,
  PostPrivacy,
  PostStorageBucket,
} from './types.ts';
import { extractErrorMessage, generateId } from './utils.ts';
import { buildLinkPreview, compressImage, extractFirstSafeUrl, sanitizeSafeHttpUrl } from './validation.ts';

const DB_NAME = 'spiderman_local_db';
const DB_VERSION = 3;

const STORE_PROFILES = 'profiles';
const STORE_SETTINGS = 'settings';
const STORE_POSTS = 'posts';
const STORE_COMMENTS = 'comments';
const STORE_FRIENDSHIPS = 'friendships';
const STORE_MEDIA = 'media';
const STORE_CONVERSATIONS = 'conversations';
const STORE_MESSAGES = 'messages';

const SELF_ID = 'self_local';

const objectUrlCache = new Map<string, string>();
let dbPromise: Promise<IDBDatabase> | null = null;

export class LocalStorageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'LocalStorageError';
  }
}

export function isIndexedDBSupported(): boolean {
  return typeof window !== 'undefined' && typeof window.indexedDB !== 'undefined';
}

function wrapDbError(err: unknown, fallback: string): LocalStorageError {
  if (err instanceof LocalStorageError) return err;
  return new LocalStorageError(extractErrorMessage(err) || fallback);
}

function openDb(): Promise<IDBDatabase> {
  if (!isIndexedDBSupported()) {
    return Promise.reject(
      new LocalStorageError('Browser storage is unavailable. Please enable site data.'),
    );
  }
  if (dbPromise) return dbPromise;

  dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
    const request = window.indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_PROFILES)) {
        db.createObjectStore(STORE_PROFILES, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_SETTINGS)) {
        db.createObjectStore(STORE_SETTINGS, { keyPath: 'key' });
      }
      if (!db.objectStoreNames.contains(STORE_POSTS)) {
        const postStore = db.createObjectStore(STORE_POSTS, { keyPath: 'id' });
        postStore.createIndex('createdAt', 'createdAt', { unique: false });
      }
      if (!db.objectStoreNames.contains(STORE_COMMENTS)) {
        const commentStore = db.createObjectStore(STORE_COMMENTS, { keyPath: 'id' });
        commentStore.createIndex('postId', 'postId', { unique: false });
      }
      if (!db.objectStoreNames.contains(STORE_FRIENDSHIPS)) {
        const friendStore = db.createObjectStore(STORE_FRIENDSHIPS, { keyPath: 'id' });
        friendStore.createIndex('status', 'status', { unique: false });
      }
      if (!db.objectStoreNames.contains(STORE_MEDIA)) {
        db.createObjectStore(STORE_MEDIA, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_CONVERSATIONS)) {
        const convStore = db.createObjectStore(STORE_CONVERSATIONS, { keyPath: 'id' });
        convStore.createIndex('peerProfileId', 'peerProfileId', { unique: false });
      }
      if (!db.objectStoreNames.contains(STORE_MESSAGES)) {
        const msgStore = db.createObjectStore(STORE_MESSAGES, { keyPath: 'id' });
        msgStore.createIndex('conversationId', 'conversationId', { unique: false });
      }
    };

    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => {
        db.close();
        dbPromise = null;
      };
      resolve(db);
    };

    request.onerror = () => {
      dbPromise = null;
      reject(wrapDbError(request.error, 'Could not open saved app data.'));
    };

    request.onblocked = () => {
      dbPromise = null;
      reject(new LocalStorageError('Please close other open tabs and reload.'));
    };
  });

  return dbPromise;
}

function txGet<T>(storeName: string, key: IDBValidKey): Promise<T | undefined> {
  return openDb().then(
    (db) =>
      new Promise<T | undefined>((resolve, reject) => {
        const tx = db.transaction(storeName, 'readonly');
        const req = tx.objectStore(storeName).get(key);
        req.onsuccess = () => resolve(req.result as T | undefined);
        req.onerror = () => reject(wrapDbError(req.error, 'Failed to read data.'));
      }),
  );
}

function txGetAll<T>(storeName: string): Promise<T[]> {
  return openDb().then(
    (db) =>
      new Promise<T[]>((resolve, reject) => {
        const tx = db.transaction(storeName, 'readonly');
        const req = tx.objectStore(storeName).getAll();
        req.onsuccess = () => resolve((req.result as T[]) || []);
        req.onerror = () => reject(wrapDbError(req.error, 'Failed to load data.'));
      }),
  );
}

function txGetAllByIndex<T>(
  storeName: string,
  indexName: string,
  key: IDBValidKey,
): Promise<T[]> {
  return openDb().then(
    (db) =>
      new Promise<T[]>((resolve, reject) => {
        const tx = db.transaction(storeName, 'readonly');
        const idx = tx.objectStore(storeName).index(indexName);
        const req = idx.getAll(key);
        req.onsuccess = () => resolve((req.result as T[]) || []);
        req.onerror = () => reject(wrapDbError(req.error, 'Failed to query data.'));
      }),
  );
}

function txPut<T>(storeName: string, value: T): Promise<void> {
  return openDb().then(
    (db) =>
      new Promise<void>((resolve, reject) => {
        const tx = db.transaction(storeName, 'readwrite');
        tx.objectStore(storeName).put(value);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(wrapDbError(tx.error, 'Failed to save changes.'));
        tx.onabort = () => reject(wrapDbError(tx.error, 'Save was interrupted.'));
      }),
  );
}

function txDelete(storeName: string, key: IDBValidKey): Promise<void> {
  return openDb().then(
    (db) =>
      new Promise<void>((resolve, reject) => {
        const tx = db.transaction(storeName, 'readwrite');
        tx.objectStore(storeName).delete(key);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(wrapDbError(tx.error, 'Failed to delete item.'));
      }),
  );
}

export async function saveMediaBlob(file: File, kind: MediaKind): Promise<string> {
  const maxDim = kind === 'avatar' ? 512 : kind === 'cover' ? 1600 : 1440;
  const blob = await compressImage(file, maxDim, 0.82);
  const id = generateId(kind);
  const record: LocalMediaRecord = {
    id,
    blob,
    mimeType: blob.type || file.type || 'image/webp',
    size: blob.size,
    kind,
    createdAt: Date.now(),
  };
  await txPut(STORE_MEDIA, record);
  const url = URL.createObjectURL(blob);
  objectUrlCache.set(id, url);
  return id;
}

export async function saveAudioBlob(blob: Blob): Promise<string> {
  const id = generateId('voice');
  const record: LocalMediaRecord = {
    id,
    blob,
    mimeType: blob.type || 'audio/webm',
    size: blob.size,
    kind: 'message_audio',
    createdAt: Date.now(),
  };
  await txPut(STORE_MEDIA, record);
  const url = URL.createObjectURL(blob);
  objectUrlCache.set(id, url);
  return id;
}

export async function getMediaObjectUrl(mediaId: string | null | undefined): Promise<string | null> {
  if (!mediaId) return null;
  const cached = objectUrlCache.get(mediaId);
  if (cached) return cached;

  const record = await txGet<LocalMediaRecord>(STORE_MEDIA, mediaId);
  if (!record?.blob) return null;

  const url = URL.createObjectURL(record.blob);
  objectUrlCache.set(mediaId, url);
  return url;
}

export async function getRawMediaBlob(
  mediaId: string | null | undefined,
): Promise<LocalMediaRecord | null> {
  if (!mediaId) return null;
  const record = await txGet<LocalMediaRecord>(STORE_MEDIA, mediaId);
  return record?.blob ? record : null;
}

export async function saveDeterministicMediaBlob(
  id: string,
  blob: Blob,
  kind: MediaKind,
): Promise<string> {
  const existing = await txGet<LocalMediaRecord>(STORE_MEDIA, id);
  if (existing?.blob) return id;
  const record: LocalMediaRecord = {
    id,
    blob,
    mimeType: blob.type || (kind === 'message_audio' ? 'audio/webm' : 'image/webp'),
    size: blob.size,
    kind,
    createdAt: Date.now(),
  };
  await txPut(STORE_MEDIA, record);
  const url = URL.createObjectURL(blob);
  objectUrlCache.set(id, url);
  return id;
}

export async function deleteMediaBlob(mediaId: string | null | undefined): Promise<void> {
  if (!mediaId) return;
  const url = objectUrlCache.get(mediaId);
  if (url) {
    URL.revokeObjectURL(url);
    objectUrlCache.delete(mediaId);
  }
  await txDelete(STORE_MEDIA, mediaId);
}

export function revokeAllObjectUrls(): void {
  objectUrlCache.forEach((url) => URL.revokeObjectURL(url));
  objectUrlCache.clear();
}

export async function ensureLocalInitialized(): Promise<{
  profile: LocalProfile;
  settings: LocalSettings;
}> {
  let settings = await txGet<LocalSettings>(STORE_SETTINGS, 'app_settings');
  let profile = await txGet<LocalProfile>(STORE_PROFILES, SELF_ID);

  if (settings && profile) {
    return { profile, settings };
  }

  const now = Date.now();

  if (!profile) {
    profile = {
      id: SELF_ID,
      displayName: 'You',
      username: 'member',
      bio: '',
      location: '',
      avatarMediaId: null,
      coverMediaId: null,
      isSelf: true,
      isDemo: false,
      createdAt: now,
      updatedAt: now,
    };
    await txPut(STORE_PROFILES, profile);
  }

  const shouldSeed = !settings?.seeded;

  settings = {
    key: 'app_settings',
    selfProfileId: profile.id,
    profileVisibility: 'friends',
    postPrivacy: 'friends',
    allowFriendRequests: true,
    showActivityStatus: false,
    notificationsEnabled: false,
    seeded: true,
    updatedAt: now,
  };
  await txPut(STORE_SETTINGS, settings);

  if (shouldSeed) {
    const sampleProfiles: LocalProfile[] = [
      {
        id: 'sample_maya',
        displayName: 'Maya Lin',
        username: 'maya_lin',
        bio: 'Street photography and monochrome design.',
        location: '',
        avatarMediaId: null,
        coverMediaId: null,
        isSelf: false,
        isDemo: true,
        createdAt: now - 1000 * 60 * 60 * 24,
        updatedAt: now - 1000 * 60 * 60 * 24,
      },
      {
        id: 'sample_devon',
        displayName: 'Devon Carter',
        username: 'devon_carter',
        bio: 'Minimal interfaces and late-night walks.',
        location: '',
        avatarMediaId: null,
        coverMediaId: null,
        isSelf: false,
        isDemo: true,
        createdAt: now - 1000 * 60 * 60 * 10,
        updatedAt: now - 1000 * 60 * 60 * 10,
      },
      {
        id: 'sample_sora',
        displayName: 'Sora Sato',
        username: 'sora_sato',
        bio: 'Night skylines and architecture.',
        location: '',
        avatarMediaId: null,
        coverMediaId: null,
        isSelf: false,
        isDemo: true,
        createdAt: now - 1000 * 60 * 60 * 4,
        updatedAt: now - 1000 * 60 * 60 * 4,
      },
    ];

    for (const p of sampleProfiles) {
      await txPut(STORE_PROFILES, p);
    }

    const sampleFriendships: LocalFriendship[] = [
      {
        id: 'fr_sample_maya',
        peerProfileId: 'sample_maya',
        status: 'accepted',
        note: '',
        createdAt: now - 1000 * 60 * 60 * 18,
        updatedAt: now - 1000 * 60 * 60 * 18,
      },
      {
        id: 'fr_sample_devon',
        peerProfileId: 'sample_devon',
        status: 'pending_in',
        note: '',
        createdAt: now - 1000 * 60 * 60 * 6,
        updatedAt: now - 1000 * 60 * 60 * 6,
      },
      {
        id: 'fr_sample_sora',
        peerProfileId: 'sample_sora',
        status: 'pending_in',
        note: '',
        createdAt: now - 1000 * 60 * 60 * 2,
        updatedAt: now - 1000 * 60 * 60 * 2,
      },
    ];

    for (const fr of sampleFriendships) {
      await txPut(STORE_FRIENDSHIPS, fr);
    }
  }

  return { profile, settings };
}

export async function getSelfProfile(): Promise<LocalProfile> {
  const existing = await txGet<LocalProfile>(STORE_PROFILES, SELF_ID);
  if (existing) return existing;
  const { profile } = await ensureLocalInitialized();
  return profile;
}

export async function getProfile(id: string): Promise<LocalProfile | null> {
  const p = await txGet<LocalProfile>(STORE_PROFILES, id);
  return p || null;
}

export async function updateSelfProfile(updates: {
  displayName?: string;
  username?: string;
  bio?: string;
  location?: string;
  avatarMediaId?: string | null;
  avatarRemoteUrl?: string;
  coverMediaId?: string | null;
}): Promise<LocalProfile> {
  const current = await getSelfProfile();
  const oldAvatar = current.avatarMediaId;
  const oldCover = current.coverMediaId;

  const updated: LocalProfile = {
    ...current,
    ...updates,
    id: current.id,
    isSelf: true,
    updatedAt: Date.now(),
  };

  await txPut(STORE_PROFILES, updated);

  const posts = await txGetAll<LocalPost>(STORE_POSTS);
  for (const post of posts) {
    if (post.authorId === current.id) {
      await txPut(STORE_POSTS, {
        ...post,
        authorName: updated.displayName,
        authorUsername: updated.username,
        authorAvatarMediaId: updated.avatarMediaId,
      });
    }
  }

  const comments = await txGetAll<LocalComment>(STORE_COMMENTS);
  for (const c of comments) {
    if (c.authorId === current.id) {
      await txPut(STORE_COMMENTS, {
        ...c,
        authorName: updated.displayName,
        authorUsername: updated.username,
        authorAvatarMediaId: updated.avatarMediaId,
      });
    }
  }

  if (updates.avatarMediaId !== undefined && oldAvatar && oldAvatar !== updates.avatarMediaId) {
    await deleteMediaBlob(oldAvatar).catch(() => {});
  }
  if (updates.coverMediaId !== undefined && oldCover && oldCover !== updates.coverMediaId) {
    await deleteMediaBlob(oldCover).catch(() => {});
  }

  broadcastUpdate('profile');
  return updated;
}

export async function getSettings(): Promise<LocalSettings> {
  const existing = await txGet<LocalSettings>(STORE_SETTINGS, 'app_settings');
  if (existing) return existing;
  const { settings } = await ensureLocalInitialized();
  return settings;
}

export async function updateSettings(
  partial: Partial<Omit<LocalSettings, 'key' | 'selfProfileId' | 'seeded'>>,
): Promise<LocalSettings> {
  const current = await getSettings();
  const next: LocalSettings = {
    ...current,
    ...partial,
    key: 'app_settings',
    updatedAt: Date.now(),
  };
  await txPut(STORE_SETTINGS, next);
  broadcastUpdate('settings');
  return next;
}

export async function listPosts(authorId?: string): Promise<LocalPost[]> {
  const all = await txGetAll<LocalPost>(STORE_POSTS);
  const filtered = authorId ? all.filter((p) => p.authorId === authorId) : all;
  return filtered.sort((a, b) => b.createdAt - a.createdAt);
}

export async function createPost(params: {
  id?: string;
  author: LocalProfile;
  title?: string;
  description?: string;
  content?: string;
  mediaFile?: File | null;
  mediaBlob?: Blob | null;
  mediaIdOverride?: string | null;
  authorPhotoURL?: string | null;
  privacy?: PostPrivacy;
  storageBucket?: PostStorageBucket;
  music?: PostMusicAttachment | null;
  remoteSynced?: boolean;
}): Promise<LocalPost> {
  const postId = params.id || generateId('post');
  let mediaId: string | null = null;
  if (params.mediaIdOverride && params.mediaBlob) {
    mediaId = await saveDeterministicMediaBlob(params.mediaIdOverride, params.mediaBlob, 'post');
  } else if (params.mediaFile) {
    mediaId = await saveMediaBlob(params.mediaFile, 'post');
  }
  const cleanTitle = (params.title || '').trim();
  const cleanDescription = (params.description || '').trim();
  const cleanContent = (params.content ?? cleanDescription).trim();
  const privacy: PostPrivacy = params.privacy || 'friends';
  const now = Date.now();
  const post: LocalPost = {
    id: postId,
    authorId: params.author.id,
    authorName: params.author.displayName,
    authorUsername: params.author.username,
    authorAvatarMediaId: params.author.avatarMediaId,
    authorPhotoURL: params.authorPhotoURL ?? params.author.avatarRemoteUrl ?? null,
    title: cleanTitle,
    description: cleanDescription,
    content: cleanContent,
    mediaId,
    privacy,
    storageBucket: params.storageBucket || privacy,
    music: params.music ?? null,
    remoteSynced: Boolean(params.remoteSynced),
    isLiked: false,
    likesCount: 0,
    commentsCount: 0,
    createdAt: now,
    updatedAt: now,
  };
  await txPut(STORE_POSTS, post);
  broadcastUpdate('posts');
  return post;
}

export async function upsertSyncedPost(post: LocalPost): Promise<LocalPost> {
  const existing = await txGet<LocalPost>(STORE_POSTS, post.id);
  const merged: LocalPost = {
    ...existing,
    ...post,
    mediaId: post.mediaId || existing?.mediaId || null,
    privacy: post.privacy ?? existing?.privacy,
    storageBucket: post.storageBucket ?? existing?.storageBucket,
    music: post.music !== undefined ? post.music : (existing?.music ?? null),
    isLiked: existing?.isLiked ?? post.isLiked ?? false,
    likesCount: existing?.likesCount ?? post.likesCount ?? 0,
    commentsCount: existing?.commentsCount ?? post.commentsCount ?? 0,
  };
  await txPut(STORE_POSTS, merged);
  return merged;
}

export async function updatePost(
  postId: string,
  updates: string | { title?: string; description?: string; content?: string },
): Promise<LocalPost> {
  const existing = await txGet<LocalPost>(STORE_POSTS, postId);
  if (!existing) throw new LocalStorageError('Post not found.');

  const patch =
    typeof updates === 'string'
      ? { content: updates.trim(), description: existing.mediaId ? updates.trim() : existing.description }
      : {
          title: updates.title !== undefined ? updates.title.trim() : existing.title,
          description:
            updates.description !== undefined ? updates.description.trim() : existing.description,
          content:
            updates.content !== undefined
              ? updates.content.trim()
              : updates.description !== undefined
                ? updates.description.trim()
                : existing.content,
        };

  const updated: LocalPost = {
    ...existing,
    ...patch,
    updatedAt: Date.now(),
  };
  await txPut(STORE_POSTS, updated);
  broadcastUpdate('posts');
  return updated;
}

export async function deletePost(postId: string): Promise<void> {
  const existing = await txGet<LocalPost>(STORE_POSTS, postId);
  if (!existing) return;

  const comments = await txGetAllByIndex<LocalComment>(STORE_COMMENTS, 'postId', postId);
  for (const c of comments) {
    await txDelete(STORE_COMMENTS, c.id);
  }
  await txDelete(STORE_POSTS, postId);
  if (existing.mediaId) {
    await deleteMediaBlob(existing.mediaId).catch(() => {});
  }
  broadcastUpdate('posts');
}

export async function togglePostLike(postId: string): Promise<LocalPost> {
  const existing = await txGet<LocalPost>(STORE_POSTS, postId);
  if (!existing) throw new LocalStorageError('Post not found.');
  const nextLiked = !existing.isLiked;
  const nextCount = Math.max(0, existing.likesCount + (nextLiked ? 1 : -1));
  const updated: LocalPost = {
    ...existing,
    isLiked: nextLiked,
    likesCount: nextCount,
    updatedAt: Date.now(),
  };
  await txPut(STORE_POSTS, updated);
  broadcastUpdate('posts');
  return updated;
}

export async function listComments(postId: string): Promise<LocalComment[]> {
  const list = await txGetAllByIndex<LocalComment>(STORE_COMMENTS, 'postId', postId);
  return list.sort((a, b) => a.createdAt - b.createdAt);
}

export async function addComment(params: {
  postId: string;
  author: LocalProfile;
  content: string;
}): Promise<{ comment: LocalComment; commentsCount: number }> {
  const post = await txGet<LocalPost>(STORE_POSTS, params.postId);
  if (!post) throw new LocalStorageError('Post not found.');

  const now = Date.now();
  const comment: LocalComment = {
    id: generateId('cmt'),
    postId: params.postId,
    authorId: params.author.id,
    authorName: params.author.displayName,
    authorUsername: params.author.username,
    authorAvatarMediaId: params.author.avatarMediaId,
    content: params.content.trim(),
    createdAt: now,
    updatedAt: now,
  };
  await txPut(STORE_COMMENTS, comment);

  const nextCount = post.commentsCount + 1;
  await txPut(STORE_POSTS, { ...post, commentsCount: nextCount, updatedAt: now });
  broadcastUpdate('posts');
  return { comment, commentsCount: nextCount };
}

export async function deleteComment(postId: string, commentId: string): Promise<number> {
  await txDelete(STORE_COMMENTS, commentId);
  const post = await txGet<LocalPost>(STORE_POSTS, postId);
  if (!post) return 0;
  const nextCount = Math.max(0, post.commentsCount - 1);
  await txPut(STORE_POSTS, { ...post, commentsCount: nextCount, updatedAt: Date.now() });
  broadcastUpdate('posts');
  return nextCount;
}

export async function listFriendEntries(): Promise<LocalFriendEntry[]> {
  const [friendships, profiles] = await Promise.all([
    txGetAll<LocalFriendship>(STORE_FRIENDSHIPS),
    txGetAll<LocalProfile>(STORE_PROFILES),
  ]);

  const byId = new Map<string, LocalProfile>();
  for (const p of profiles) {
    byId.set(p.id, p);
  }

  const entries: LocalFriendEntry[] = [];
  for (const fr of friendships) {
    const profile = byId.get(fr.peerProfileId);
    if (profile) {
      entries.push({ friendship: fr, profile });
    }
  }
  return entries.sort((a, b) => b.friendship.updatedAt - a.friendship.updatedAt);
}

export async function addLocalFriendEntry(params: {
  displayName: string;
  username: string;
  bio: string;
  status: FriendshipStatus;
}): Promise<LocalFriendEntry> {
  const now = Date.now();
  const profile: LocalProfile = {
    id: generateId('peer'),
    displayName: params.displayName.trim(),
    username: params.username.trim().toLowerCase(),
    bio: params.bio.trim(),
    location: '',
    avatarMediaId: null,
    coverMediaId: null,
    isSelf: false,
    isDemo: true,
    createdAt: now,
    updatedAt: now,
  };
  await txPut(STORE_PROFILES, profile);

  const friendship: LocalFriendship = {
    id: generateId('fr'),
    peerProfileId: profile.id,
    status: params.status,
    note: '',
    createdAt: now,
    updatedAt: now,
  };
  await txPut(STORE_FRIENDSHIPS, friendship);

  broadcastUpdate('friends');
  return { friendship, profile };
}

export async function updateFriendshipStatus(
  friendshipId: string,
  status: FriendshipStatus,
): Promise<LocalFriendship> {
  const existing = await txGet<LocalFriendship>(STORE_FRIENDSHIPS, friendshipId);
  if (!existing) throw new LocalStorageError('Request not found.');
  const updated: LocalFriendship = {
    ...existing,
    status,
    updatedAt: Date.now(),
  };
  await txPut(STORE_FRIENDSHIPS, updated);
  broadcastUpdate('friends');
  return updated;
}

export async function removeFriendship(friendshipId: string): Promise<void> {
  const existing = await txGet<LocalFriendship>(STORE_FRIENDSHIPS, friendshipId);
  if (!existing) return;
  await txDelete(STORE_FRIENDSHIPS, friendshipId);
  if (existing.peerProfileId !== SELF_ID) {
    const peer = await txGet<LocalProfile>(STORE_PROFILES, existing.peerProfileId);
    if (peer && !peer.isSelf) {
      await txDelete(STORE_PROFILES, peer.id);
    }
  }
  broadcastUpdate('friends');
}

export async function listDirectoryProfiles(): Promise<LocalProfile[]> {
  const profiles = await txGetAll<LocalProfile>(STORE_PROFILES);
  return profiles
    .filter((p) => !p.isSelf)
    .sort((a, b) => a.displayName.localeCompare(b.displayName));
}

export async function sendFriendRequest(peerProfileId: string): Promise<LocalFriendship> {
  const peer = await txGet<LocalProfile>(STORE_PROFILES, peerProfileId);
  if (!peer || peer.isSelf) {
    throw new LocalStorageError('Profile not found.');
  }

  const all = await txGetAll<LocalFriendship>(STORE_FRIENDSHIPS);
  const existing = all.find((fr) => fr.peerProfileId === peerProfileId);

  if (existing) {
    if (existing.status === 'accepted') {
      throw new LocalStorageError('You are already friends.');
    }
    if (existing.status === 'pending_out') {
      throw new LocalStorageError('Friend request already sent.');
    }
    if (existing.status === 'pending_in') {
      throw new LocalStorageError('This person already sent you a friend request.');
    }
    const updated: LocalFriendship = {
      ...existing,
      status: 'pending_out',
      updatedAt: Date.now(),
    };
    await txPut(STORE_FRIENDSHIPS, updated);
    broadcastUpdate('friends');
    return updated;
  }

  const now = Date.now();
  const friendship: LocalFriendship = {
    id: generateId('fr'),
    peerProfileId,
    status: 'pending_out',
    note: '',
    createdAt: now,
    updatedAt: now,
  };
  await txPut(STORE_FRIENDSHIPS, friendship);
  broadcastUpdate('friends');
  return friendship;
}

// ---------------------------------------------------------------------------
// Private Messaging (Text, Photo, Link, Voice)
// ---------------------------------------------------------------------------

export async function getOrCreateConversation(peerProfileId: string): Promise<LocalConversation> {
  const existingList = await txGetAllByIndex<LocalConversation>(
    STORE_CONVERSATIONS,
    'peerProfileId',
    peerProfileId,
  );
  if (existingList.length > 0) {
    return existingList[0];
  }
  const now = Date.now();
  const conv: LocalConversation = {
    id: `conv_${peerProfileId}`,
    peerProfileId,
    lastMessageText: '',
    lastMessageType: 'text',
    lastMessageAt: now,
    createdAt: now,
    updatedAt: now,
  };
  await txPut(STORE_CONVERSATIONS, conv);
  broadcastUpdate('messages');
  return conv;
}

export async function listConversationEntries(): Promise<LocalConversationEntry[]> {
  const [conversations, profiles] = await Promise.all([
    txGetAll<LocalConversation>(STORE_CONVERSATIONS),
    txGetAll<LocalProfile>(STORE_PROFILES),
  ]);

  const byId = new Map<string, LocalProfile>();
  for (const p of profiles) {
    byId.set(p.id, p);
  }

  const entries: LocalConversationEntry[] = [];
  for (const conv of conversations) {
    const peer = byId.get(conv.peerProfileId);
    if (peer && !peer.isSelf) {
      entries.push({ conversation: conv, peer });
    }
  }
  return entries.sort((a, b) => b.conversation.lastMessageAt - a.conversation.lastMessageAt);
}

export async function listMessages(conversationId: string): Promise<LocalMessage[]> {
  const msgs = await txGetAllByIndex<LocalMessage>(STORE_MESSAGES, 'conversationId', conversationId);
  return msgs.sort((a, b) => a.createdAt - b.createdAt);
}

export async function sendMessage(params: {
  conversationId: string;
  senderId: string;
  type: MessageType;
  text?: string;
  photoFile?: File | null;
  linkRaw?: string;
  audioBlob?: Blob | null;
  audioDurationSec?: number | null;
}): Promise<LocalMessage> {
  const conv = await txGet<LocalConversation>(STORE_CONVERSATIONS, params.conversationId);
  if (!conv) throw new LocalStorageError('Conversation not found.');

  let mediaId: string | null = null;
  let linkUrl: string | null = null;
  let linkHost: string | null = null;
  let linkTitle: string | null = null;
  let finalText = (params.text || '').trim();
  let finalType: MessageType = params.type;

  if (params.type === 'photo') {
    if (!params.photoFile) throw new LocalStorageError('Choose a photo to send.');
    mediaId = await saveMediaBlob(params.photoFile, 'message_photo');
  } else if (params.type === 'voice') {
    if (!params.audioBlob) throw new LocalStorageError('Record a voice message first.');
    mediaId = await saveAudioBlob(params.audioBlob);
  } else if (params.type === 'link') {
    const safe = sanitizeSafeHttpUrl(params.linkRaw || finalText);
    if (!safe) throw new LocalStorageError('Enter a valid website link (http:// or https://).');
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
    if (!finalText) throw new LocalStorageError('Type a message before sending.');
  }

  const now = Date.now();
  const msg: LocalMessage = {
    id: generateId('msg'),
    conversationId: conv.id,
    senderId: params.senderId,
    type: finalType,
    text: finalText,
    linkUrl,
    linkHost,
    linkTitle,
    mediaId,
    audioDurationSec:
      finalType === 'voice' && typeof params.audioDurationSec === 'number'
        ? Math.max(1, Math.round(params.audioDurationSec))
        : null,
    createdAt: now,
  };

  await txPut(STORE_MESSAGES, msg);

  const summary =
    finalType === 'photo'
      ? finalText || 'Photo'
      : finalType === 'voice'
      ? 'Voice message'
      : finalType === 'link'
      ? linkHost || finalText
      : finalText;

  await txPut(STORE_CONVERSATIONS, {
    ...conv,
    lastMessageText: summary.slice(0, 120),
    lastMessageType: finalType,
    lastMessageAt: now,
    updatedAt: now,
  });

  broadcastUpdate('messages');
  return msg;
}

export async function getMessageById(msgId: string): Promise<LocalMessage | null> {
  const existing = await txGet<LocalMessage>(STORE_MESSAGES, msgId);
  return existing || null;
}

export async function saveLocalMessageRecord(msg: LocalMessage): Promise<void> {
  await txPut(STORE_MESSAGES, msg);
  broadcastUpdate('messages');
}

const DELIVERY_RANK: Record<string, number> = {
  failed: 0,
  sending: 1,
  sent: 2,
  delivered: 3,
  read: 4,
};

export async function upsertSyncedMessage(msg: LocalMessage): Promise<LocalMessage> {
  const existing = await txGet<LocalMessage>(STORE_MESSAGES, msg.id);

  // If the message was deleted for everyone, wipe content and cached local media immediately
  if (msg.deletedForEveryone) {
    if (existing?.mediaId) {
      await deleteMediaBlob(existing.mediaId).catch(() => {});
    }
    const wiped: LocalMessage = {
      ...existing,
      ...msg,
      text: '',
      linkUrl: null,
      linkHost: null,
      linkTitle: null,
      mediaId: null,
      audioDurationSec: null,
      errorReason: null,
      deletedForEveryone: true,
      deletedAt: msg.deletedAt ?? existing?.deletedAt ?? Date.now(),
      deletedBy: msg.deletedBy ?? existing?.deletedBy ?? null,
      deliveryStatus: msg.deliveryStatus || existing?.deliveryStatus || 'sent',
      remoteSynced: Boolean(existing?.remoteSynced || msg.remoteSynced),
      deliveredAt: msg.deliveredAt ?? existing?.deliveredAt ?? null,
      readAt: msg.readAt ?? existing?.readAt ?? null,
    };
    await txPut(STORE_MESSAGES, wiped);
    return wiped;
  }

  const mergedMediaId = existing?.mediaId || msg.mediaId || null;

  let mergedStatus = msg.deliveryStatus || existing?.deliveryStatus || 'sent';
  if (existing?.deliveryStatus && msg.deliveryStatus) {
    const existingRank = DELIVERY_RANK[existing.deliveryStatus] ?? 0;
    const nextRank = DELIVERY_RANK[msg.deliveryStatus] ?? 0;
    if (existingRank > nextRank && msg.deliveryStatus !== 'failed') {
      mergedStatus = existing.deliveryStatus;
    }
  }

  const next: LocalMessage = {
    ...existing,
    ...msg,
    mediaId: mergedMediaId,
    forwarded: Boolean(msg.forwarded ?? existing?.forwarded),
    forwardedFrom: msg.forwardedFrom ?? existing?.forwardedFrom ?? null,
    deletedForEveryone: Boolean(existing?.deletedForEveryone || msg.deletedForEveryone),
    deletedAt: msg.deletedAt ?? existing?.deletedAt ?? null,
    deletedBy: msg.deletedBy ?? existing?.deletedBy ?? null,
    deliveryStatus: mergedStatus,
    remoteSynced: Boolean(existing?.remoteSynced || msg.remoteSynced),
    deliveredAt: msg.deliveredAt ?? existing?.deliveredAt ?? null,
    readAt: msg.readAt ?? existing?.readAt ?? null,
    errorReason: msg.errorReason !== undefined ? msg.errorReason : existing?.errorReason ?? null,
  };

  await txPut(STORE_MESSAGES, next);
  return next;
}

export async function markLocalMessageDeletedForEveryone(
  msgId: string,
  deletedBy: string,
  deletedAt = Date.now(),
): Promise<LocalMessage | null> {
  const existing = await txGet<LocalMessage>(STORE_MESSAGES, msgId);
  if (!existing) return null;
  if (existing.mediaId) {
    await deleteMediaBlob(existing.mediaId).catch(() => {});
  }
  const wiped: LocalMessage = {
    ...existing,
    text: '',
    linkUrl: null,
    linkHost: null,
    linkTitle: null,
    mediaId: null,
    audioDurationSec: null,
    errorReason: null,
    deletedForEveryone: true,
    deletedAt,
    deletedBy,
  };
  await txPut(STORE_MESSAGES, wiped);
  broadcastUpdate('messages');
  return wiped;
}

export async function updateMessageDelivery(
  msgId: string,
  patch: Partial<
    Pick<LocalMessage, 'deliveryStatus' | 'errorReason' | 'remoteSynced' | 'deliveredAt' | 'readAt'>
  >,
): Promise<LocalMessage | null> {
  const existing = await txGet<LocalMessage>(STORE_MESSAGES, msgId);
  if (!existing) return null;
  const next: LocalMessage = { ...existing, ...patch };
  await txPut(STORE_MESSAGES, next);
  broadcastUpdate('messages');
  return next;
}

export async function listUnsyncedOutgoingMessages(senderId: string): Promise<LocalMessage[]> {
  const all = await txGetAll<LocalMessage>(STORE_MESSAGES);
  return all
    .filter(
      (m) =>
        m.senderId === senderId &&
        Boolean(m.recipientId) &&
        !m.remoteSynced &&
        (m.deliveryStatus === 'sending' || m.deliveryStatus === 'failed'),
    )
    .sort((a, b) => a.createdAt - b.createdAt);
}

export async function upsertConversationSummary(params: {
  id: string;
  peerProfileId: string;
  lastMessageText: string;
  lastMessageType: MessageType;
  lastMessageAt: number;
}): Promise<void> {
  const existing = await txGet<LocalConversation>(STORE_CONVERSATIONS, params.id);
  const now = Date.now();
  const next: LocalConversation = {
    id: params.id,
    peerProfileId: params.peerProfileId,
    lastMessageText: params.lastMessageText.slice(0, 120),
    lastMessageType: params.lastMessageType,
    lastMessageAt: Math.max(existing?.lastMessageAt || 0, params.lastMessageAt),
    createdAt: existing?.createdAt || now,
    updatedAt: now,
  };
  await txPut(STORE_CONVERSATIONS, next);
}

export async function deleteMessage(messageId: string): Promise<void> {
  const existing = await txGet<LocalMessage>(STORE_MESSAGES, messageId);
  if (!existing) return;
  await txDelete(STORE_MESSAGES, messageId);
  if (existing.mediaId) {
    await deleteMediaBlob(existing.mediaId).catch(() => {});
  }
  broadcastUpdate('messages');
}

export async function clearAllLocalData(): Promise<{
  profile: LocalProfile;
  settings: LocalSettings;
}> {
  revokeAllObjectUrls();
  const db = await openDb();

  const stores = [
    STORE_PROFILES,
    STORE_SETTINGS,
    STORE_POSTS,
    STORE_COMMENTS,
    STORE_FRIENDSHIPS,
    STORE_MEDIA,
    STORE_CONVERSATIONS,
    STORE_MESSAGES,
  ];

  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(stores, 'readwrite');
    for (const s of stores) {
      tx.objectStore(s).clear();
    }
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(wrapDbError(tx.error, 'Could not reset app data.'));
  });

  if (typeof window !== 'undefined' && 'caches' in window) {
    try {
      const names = await window.caches.keys();
      await Promise.all(names.map((name) => window.caches.delete(name)));
    } catch {
      // silent
    }
  }

  const now = Date.now();
  const blankProfile: LocalProfile = {
    id: SELF_ID,
    displayName: 'You',
    username: 'member',
    bio: '',
    location: '',
    avatarMediaId: null,
    coverMediaId: null,
    isSelf: true,
    isDemo: false,
    createdAt: now,
    updatedAt: now,
  };
  const blankSettings: LocalSettings = {
    key: 'app_settings',
    selfProfileId: SELF_ID,
    profileVisibility: 'friends',
    postPrivacy: 'friends',
    allowFriendRequests: true,
    showActivityStatus: false,
    notificationsEnabled: false,
    seeded: true,
    updatedAt: now,
  };

  await txPut(STORE_PROFILES, blankProfile);
  await txPut(STORE_SETTINGS, blankSettings);
  broadcastUpdate('posts');
  broadcastUpdate('friends');
  broadcastUpdate('profile');
  broadcastUpdate('settings');

  return { profile: blankProfile, settings: blankSettings };
}
