/**
 * Local IndexedDB cache for images, posts, and messages.
 *
 * IMPORTANT: Local cache is ONLY for performance and offline reading.
 * Shared posts and cloud messages are NEVER stored solely in IndexedDB.
 */

const DB_NAME = 'spiderman_cache_v1';
const DB_VERSION = 1;

const STORE_IMAGES = 'images';
const STORE_MESSAGES = 'messages';
const STORE_POSTS = 'posts';
const MAX_CACHED_IMAGES = 150;

interface CachedImageEntry {
  url: string;
  blob: Blob;
  cachedAt: number;
  size: number;
}

interface CachedMessagesEntry {
  conversationId: string;
  items: unknown[];
  cachedAt: number;
}

interface CachedPostsEntry {
  key: string;
  items: unknown[];
  cachedAt: number;
}

let dbPromise: Promise<IDBDatabase> | null = null;

function openCacheDb(): Promise<IDBDatabase> {
  if (typeof indexedDB === 'undefined') {
    return Promise.reject(new Error('IndexedDB unavailable'));
  }
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_IMAGES)) {
          const imgStore = db.createObjectStore(STORE_IMAGES, { keyPath: 'url' });
          imgStore.createIndex('cachedAt', 'cachedAt', { unique: false });
        }
        if (!db.objectStoreNames.contains(STORE_MESSAGES)) {
          db.createObjectStore(STORE_MESSAGES, { keyPath: 'conversationId' });
        }
        if (!db.objectStoreNames.contains(STORE_POSTS)) {
          db.createObjectStore(STORE_POSTS, { keyPath: 'key' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  return dbPromise;
}

export async function getCachedImageUrl(remoteUrl: string): Promise<string | null> {
  if (!remoteUrl || !remoteUrl.startsWith('http')) return null;
  try {
    const db = await openCacheDb();
    return await new Promise((resolve) => {
      const tx = db.transaction(STORE_IMAGES, 'readonly');
      const req = tx.objectStore(STORE_IMAGES).get(remoteUrl);
      req.onsuccess = () => {
        const entry = req.result as CachedImageEntry | undefined;
        if (entry?.blob) {
          resolve(URL.createObjectURL(entry.blob));
        } else {
          resolve(null);
        }
      };
      req.onerror = () => resolve(null);
    });
  } catch {
    return null;
  }
}

export async function putCachedImageBlob(remoteUrl: string, blob: Blob): Promise<void> {
  if (!remoteUrl || !remoteUrl.startsWith('http')) return;
  try {
    const db = await openCacheDb();
    const tx = db.transaction(STORE_IMAGES, 'readwrite');
    const store = tx.objectStore(STORE_IMAGES);
    store.put({
      url: remoteUrl,
      blob,
      cachedAt: Date.now(),
      size: blob.size,
    } satisfies CachedImageEntry);

    // Prune oldest images beyond limit
    const countReq = store.count();
    countReq.onsuccess = () => {
      if (countReq.result > MAX_CACHED_IMAGES) {
        const idx = store.index('cachedAt');
        let toDelete = countReq.result - MAX_CACHED_IMAGES;
        const cursorReq = idx.openCursor();
        cursorReq.onsuccess = () => {
          const cursor = cursorReq.result;
          if (cursor && toDelete > 0) {
            cursor.delete();
            toDelete -= 1;
            cursor.continue();
          }
        };
      }
    };
  } catch {
    // Non-fatal cache error
  }
}

export async function fetchAndCacheImage(remoteUrl: string): Promise<string> {
  const existing = await getCachedImageUrl(remoteUrl);
  if (existing) return existing;

  try {
    const res = await fetch(remoteUrl, { mode: 'cors', credentials: 'omit' });
    if (!res.ok) return remoteUrl;
    const blob = await res.blob();
    if (!blob.type.startsWith('image/')) return remoteUrl;
    await putCachedImageBlob(remoteUrl, blob);
    return URL.createObjectURL(blob);
  } catch {
    return remoteUrl;
  }
}

export async function saveCachedMessages(conversationId: string, items: unknown[]): Promise<void> {
  try {
    const db = await openCacheDb();
    const tx = db.transaction(STORE_MESSAGES, 'readwrite');
    const serializable = items.slice(-100).map((item) => {
      const copy = { ...(item as Record<string, unknown>) };
      delete copy.localObjectUrl;
      copy.isLocalCacheOnly = true;
      return copy;
    });
    tx.objectStore(STORE_MESSAGES).put({
      conversationId,
      items: serializable,
      cachedAt: Date.now(),
    } satisfies CachedMessagesEntry);
  } catch {
    // Ignore quota errors
  }
}

export async function loadCachedMessages<T>(conversationId: string): Promise<T[]> {
  try {
    const db = await openCacheDb();
    return await new Promise((resolve) => {
      const tx = db.transaction(STORE_MESSAGES, 'readonly');
      const req = tx.objectStore(STORE_MESSAGES).get(conversationId);
      req.onsuccess = () => {
        const entry = req.result as CachedMessagesEntry | undefined;
        resolve((entry?.items as T[]) || []);
      };
      req.onerror = () => resolve([]);
    });
  } catch {
    return [];
  }
}

export async function saveCachedPosts(items: unknown[], key = 'public_feed'): Promise<void> {
  try {
    const db = await openCacheDb();
    const tx = db.transaction(STORE_POSTS, 'readwrite');
    const serializable = items.slice(0, 40).map((item) => {
      const copy = { ...(item as Record<string, unknown>) };
      copy.isCachedOffline = true;
      return copy;
    });
    tx.objectStore(STORE_POSTS).put({
      key,
      items: serializable,
      cachedAt: Date.now(),
    } satisfies CachedPostsEntry);
  } catch {
    // Ignore quota errors
  }
}

export async function loadCachedPosts<T>(key = 'public_feed'): Promise<T[]> {
  try {
    const db = await openCacheDb();
    return await new Promise((resolve) => {
      const tx = db.transaction(STORE_POSTS, 'readonly');
      const req = tx.objectStore(STORE_POSTS).get(key);
      req.onsuccess = () => {
        const entry = req.result as CachedPostsEntry | undefined;
        resolve((entry?.items as T[]) || []);
      };
      req.onerror = () => resolve([]);
    });
  } catch {
    return [];
  }
}

export interface CacheStats {
  imageCount: number;
  imageBytes: number;
  conversationCount: number;
  postSnapshotCount: number;
}

export async function getCacheStats(): Promise<CacheStats> {
  try {
    const db = await openCacheDb();
    const images = await new Promise<CachedImageEntry[]>((resolve) => {
      const req = db.transaction(STORE_IMAGES, 'readonly').objectStore(STORE_IMAGES).getAll();
      req.onsuccess = () => resolve((req.result as CachedImageEntry[]) || []);
      req.onerror = () => resolve([]);
    });
    const convCount = await new Promise<number>((resolve) => {
      const req = db.transaction(STORE_MESSAGES, 'readonly').objectStore(STORE_MESSAGES).count();
      req.onsuccess = () => resolve(req.result || 0);
      req.onerror = () => resolve(0);
    });
    const postCount = await new Promise<number>((resolve) => {
      const req = db.transaction(STORE_POSTS, 'readonly').objectStore(STORE_POSTS).count();
      req.onsuccess = () => resolve(req.result || 0);
      req.onerror = () => resolve(0);
    });

    return {
      imageCount: images.length,
      imageBytes: images.reduce((acc, item) => acc + (item.size || 0), 0),
      conversationCount: convCount,
      postSnapshotCount: postCount,
    };
  } catch {
    return { imageCount: 0, imageBytes: 0, conversationCount: 0, postSnapshotCount: 0 };
  }
}

export async function clearAllLocalCache(): Promise<void> {
  try {
    const db = await openCacheDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction([STORE_IMAGES, STORE_MESSAGES, STORE_POSTS], 'readwrite');
      tx.objectStore(STORE_IMAGES).clear();
      tx.objectStore(STORE_MESSAGES).clear();
      tx.objectStore(STORE_POSTS).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    // Non-fatal
  }
}
