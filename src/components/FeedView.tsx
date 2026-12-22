import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Loader2, RefreshCw } from 'lucide-react';
import type { QueryDocumentSnapshot } from 'firebase/firestore';
import { PostComposer } from './PostComposer.tsx';
import { PostCard } from './PostCard.tsx';
import { fetchPostsPage } from '../lib/dataService.ts';
import { loadCachedPosts, saveCachedPosts } from '../lib/indexedCache.ts';
import type { Post, PublicProfile } from '../lib/types.ts';
import { extractErrorMessage } from '../lib/utils.ts';

interface FeedViewProps {
  profile: PublicProfile;
  onOpenProfile: (uid: string) => void;
}

export const FeedView: React.FC<FeedViewProps> = ({ profile, onOpenProfile }) => {
  const [posts, setPosts] = useState<Post[]>([]);
  const [cursor, setCursor] = useState<QueryDocumentSnapshot | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [usingCache, setUsingCache] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const sentinelRef = useRef<HTMLDivElement>(null);

  const loadInitial = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const page = await fetchPostsPage(12, null);
      setPosts(page.posts);
      setCursor(page.lastDoc);
      setHasMore(page.hasMore);
      setUsingCache(false);
      void saveCachedPosts(page.posts);
    } catch (err) {
      const cached = await loadCachedPosts<Post>();
      if (cached.length > 0) {
        setPosts(cached);
        setUsingCache(true);
      } else {
        setError(extractErrorMessage(err));
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadInitial();
  }, [loadInitial]);

  const loadMore = useCallback(async () => {
    if (!hasMore || loadingMore || !cursor) return;
    setLoadingMore(true);
    try {
      const page = await fetchPostsPage(12, cursor);
      setPosts((prev) => {
        const ids = new Set(prev.map((p) => p.id));
        const next = [...prev, ...page.posts.filter((p) => !ids.has(p.id))];
        void saveCachedPosts(next);
        return next;
      });
      setCursor(page.lastDoc);
      setHasMore(page.hasMore);
    } catch (err) {
      setError(extractErrorMessage(err));
    } finally {
      setLoadingMore(false);
    }
  }, [cursor, hasMore, loadingMore]);

  useEffect(() => {
    const el = sentinelRef.current;
    if (!el || !hasMore) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) {
          void loadMore();
        }
      },
      { rootMargin: '200px' },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [hasMore, loadMore]);

  return (
    <div className="min-h-screen">
      <div className="sticky top-0 z-20 h-14 px-4 sm:px-5 border-b border-neutral-900 bg-black/85 backdrop-blur-md flex items-center justify-between">
        <h1 className="font-display text-lg font-semibold text-white">Feed</h1>
        <button
          type="button"
          onClick={() => void loadInitial()}
          aria-label="Refresh feed"
          className="p-2 text-neutral-400 hover:text-white rounded-lg hover:bg-neutral-900 transition-colors"
        >
          <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
        </button>
      </div>

      <PostComposer
        profile={profile}
        onPostCreated={(newPost) => setPosts((prev) => [newPost, ...prev])}
      />

      {usingCache && (
        <div className="px-4 sm:px-5 py-2.5 border-b border-neutral-900 bg-neutral-950 text-xs text-amber-300">
          Showing cached local feed snapshot. Reconnect to load new posts.
        </div>
      )}

      {error && (
        <div className="px-4 sm:px-5 py-3 border-b border-neutral-900 bg-rose-950/30 text-xs text-rose-300">
          {error}
        </div>
      )}

      {loading ? (
        <div className="divide-y divide-neutral-900">
          {[1, 2, 3].map((n) => (
            <div key={n} className="p-5 space-y-3 animate-pulse">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-full bg-neutral-900" />
                <div className="space-y-2 flex-1">
                  <div className="h-3 w-36 bg-neutral-900 rounded" />
                  <div className="h-2.5 w-20 bg-neutral-900 rounded" />
                </div>
              </div>
              <div className="h-4 w-4/5 bg-neutral-900 rounded" />
              <div className="h-4 w-2/5 bg-neutral-900 rounded" />
            </div>
          ))}
        </div>
      ) : posts.length === 0 ? (
        <div className="p-12 text-center space-y-2">
          <h2 className="text-base font-semibold text-white">No posts yet</h2>
          <p className="text-sm text-neutral-500">
            Publish the first text update, photo, or video link above to get the feed started.
          </p>
        </div>
      ) : (
        <>
          {posts.map((post) => (
            <PostCard
              key={post.id}
              post={post}
              currentProfile={profile}
              onOpenProfile={onOpenProfile}
              onDeleted={(id) => setPosts((prev) => prev.filter((p) => p.id !== id))}
              onUpdated={(id, nextContent) =>
                setPosts((prev) =>
                  prev.map((p) => (p.id === id ? { ...p, content: nextContent } : p)),
                )
              }
            />
          ))}

          <div ref={sentinelRef} className="p-6 text-center">
            {loadingMore ? (
              <span className="inline-flex items-center gap-2 text-xs text-neutral-400">
                <Loader2 className="w-4 h-4 animate-spin" />
                Loading more posts…
              </span>
            ) : hasMore ? (
              <button
                type="button"
                onClick={() => void loadMore()}
                className="px-4 py-2 text-xs font-medium text-neutral-300 border border-neutral-800 rounded-lg hover:bg-neutral-900 transition-colors"
              >
                Load more
              </button>
            ) : (
              <span className="text-xs text-neutral-600">You are all caught up.</span>
            )}
          </div>
        </>
      )}
    </div>
  );
};
