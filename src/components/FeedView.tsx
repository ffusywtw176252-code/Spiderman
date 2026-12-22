import React, { useCallback, useEffect, useState } from 'react';
import { Loader2, RefreshCw } from 'lucide-react';
import { PostComposer } from './PostComposer.tsx';
import { PostCard } from './PostCard.tsx';
import { subscribeUpdates } from '../lib/backgroundSync.ts';
import { listPosts } from '../lib/localDb.ts';
import type { LocalPost, LocalProfile } from '../lib/types.ts';
import { extractErrorMessage } from '../lib/utils.ts';

interface FeedViewProps {
  profile: LocalProfile;
  onOpenProfile: (id: string) => void;
}

export const FeedView: React.FC<FeedViewProps> = ({ profile, onOpenProfile }) => {
  const [posts, setPosts] = useState<LocalPost[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadPosts = useCallback(async () => {
    setError(null);
    try {
      const items = await listPosts();
      setPosts(items);
    } catch (err) {
      setError(extractErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadPosts();
  }, [loadPosts, profile.updatedAt]);

  useEffect(() => {
    return subscribeUpdates((topic) => {
      if (topic === 'posts' || topic === 'profile') {
        void loadPosts();
      }
    });
  }, [loadPosts]);

  return (
    <div className="min-h-full">
      {/* Sticky Home Header */}
      <div className="sticky top-13 lg:top-0 z-20 h-13 px-4 sm:px-5 border-b border-neutral-900 bg-black/95 backdrop-blur-md flex items-center justify-between gap-3">
        <h1 className="text-base font-semibold text-white">Home</h1>
        <button
          type="button"
          onClick={() => {
            setLoading(true);
            void loadPosts();
          }}
          aria-label="Refresh feed"
          className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-neutral-400 hover:text-white hover:bg-neutral-900 transition-colors"
        >
          <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
        </button>
      </div>

      {/* Text & Photo Composer */}
      <PostComposer
        profile={profile}
        onPostCreated={(created) => setPosts((prev) => [created, ...prev])}
      />

      {error && (
        <div
          role="alert"
          className="mx-4 my-4 border border-rose-500/40 bg-rose-950/30 rounded-xl px-4 py-3 text-xs text-rose-200"
        >
          {error}
        </div>
      )}

      {loading ? (
        <div className="py-16 flex items-center justify-center gap-2 text-sm text-neutral-500">
          <Loader2 className="w-4 h-4 animate-spin" />
          Loading…
        </div>
      ) : posts.length === 0 ? (
        <div className="py-16 px-6 text-center space-y-2">
          <p className="text-sm font-medium text-neutral-300">No posts yet</p>
          <p className="text-xs text-neutral-500 max-w-xs mx-auto leading-relaxed">
            Share a thought or upload a photo above to get started.
          </p>
        </div>
      ) : (
        <div>
          {posts.map((post) => (
            <PostCard
              key={post.id}
              post={post}
              currentProfile={profile}
              onOpenProfile={onOpenProfile}
              onPostUpdated={(updated) =>
                setPosts((prev) => prev.map((p) => (p.id === updated.id ? updated : p)))
              }
              onPostDeleted={(postId) =>
                setPosts((prev) => prev.filter((p) => p.id !== postId))
              }
            />
          ))}
        </div>
      )}
    </div>
  );
};
