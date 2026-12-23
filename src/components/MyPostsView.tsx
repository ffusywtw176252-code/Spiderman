import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowLeft, FileText, Loader2, RefreshCw } from 'lucide-react';
import { PostCard } from './PostCard.tsx';
import { useLocalApp } from '../contexts/LocalAppContext.tsx';
import { subscribeUpdates } from '../lib/backgroundSync.ts';
import {
  getRawMediaBlob,
  listPosts,
  saveDeterministicMediaBlob,
  upsertSyncedPost,
} from '../lib/localDb.ts';
import {
  downloadPostMediaBlob,
  fetchAuthorizedAuthorPosts,
  friendlyRealtimeError,
  isRealtimeDbConfigured,
  subscribeAuthorizedAuthorPosts,
} from '../lib/realtimeDb.ts';
import type { LocalPost, LocalProfile, RealtimePostRecord } from '../lib/types.ts';

interface MyPostsViewProps {
  profile: LocalProfile;
  onBack: () => void;
  onOpenProfile?: (id: string) => void;
  onGoHome?: () => void;
}

export const MyPostsView: React.FC<MyPostsViewProps> = ({
  profile,
  onBack,
  onOpenProfile,
  onGoHome,
}) => {
  const { authUser } = useLocalApp();
  const [posts, setPosts] = useState<LocalPost[]>([]);
  const [loading, setLoading] = useState(Boolean(authUser));
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const remotePostIdsRef = useRef<Set<string> | null>(null);
  const mountedRef = useRef(true);
  const syncSeqRef = useRef(0);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const buildAuthorPostsList = useCallback(
    async (uid: string, allowedRemoteIds: Set<string> | null): Promise<LocalPost[]> => {
      const localOwnPosts = await listPosts(uid);
      const deduped = new Map<string, LocalPost>();

      for (const post of localOwnPosts) {
        if (post.authorId !== uid) continue;
        // Once Firebase has responded, exclude previously synced posts that were removed remotely
        if (allowedRemoteIds && post.remoteSynced && !allowedRemoteIds.has(post.id)) {
          continue;
        }
        deduped.set(post.id, post);
      }

      return Array.from(deduped.values()).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
    },
    [],
  );

  const syncRemoteRecords = useCallback(
    async (uid: string, remotePosts: RealtimePostRecord[]) => {
      const seq = (syncSeqRef.current += 1);
      const nextRemoteIds = new Set<string>();

      for (const rec of remotePosts) {
        if (rec.authorId !== uid) continue;
        nextRemoteIds.add(rec.id);

        try {
          const deterministicMediaId = rec.hasPhoto ? `media_${rec.id}` : null;
          let resolvedMediaId: string | null = null;
          if (deterministicMediaId) {
            const existingBlob = await getRawMediaBlob(deterministicMediaId);
            if (existingBlob) {
              resolvedMediaId = deterministicMediaId;
            } else {
              try {
                const blob = await downloadPostMediaBlob(rec);
                await saveDeterministicMediaBlob(deterministicMediaId, blob, 'post');
                resolvedMediaId = deterministicMediaId;
              } catch {
                resolvedMediaId = null;
              }
            }
          }

          await upsertSyncedPost({
            id: rec.id,
            authorId: rec.authorId,
            authorName: rec.authorName || profile.displayName || 'Member',
            authorUsername: rec.authorUsername || profile.username || 'member',
            authorAvatarMediaId: profile.avatarMediaId,
            authorPhotoURL: rec.authorPhotoURL || profile.avatarRemoteUrl || null,
            title: rec.title || '',
            description: rec.description || rec.content || '',
            content: rec.content || rec.description || '',
            mediaId: resolvedMediaId,
            privacy: rec.privacy,
            storageBucket: rec.storageBucket,
            music: rec.music ?? null,
            remoteSynced: true,
            isLiked: false,
            likesCount: 0,
            commentsCount: 0,
            createdAt: rec.createdAt,
            updatedAt: rec.updatedAt || rec.createdAt,
          });
        } catch {
          // Keep syncing remaining posts even if one media payload fails
        }
      }

      if (!mountedRef.current || seq !== syncSeqRef.current) return;
      remotePostIdsRef.current = nextRemoteIds;

      const merged = await buildAuthorPostsList(uid, nextRemoteIds);
      if (!mountedRef.current || seq !== syncSeqRef.current) return;
      setPosts(merged);
      setLoading(false);
      setRefreshing(false);
    },
    [
      buildAuthorPostsList,
      profile.avatarMediaId,
      profile.avatarRemoteUrl,
      profile.displayName,
      profile.username,
    ],
  );

  // Live subscription to the authenticated user's posts in Firebase Realtime Database
  useEffect(() => {
    remotePostIdsRef.current = null;
    setError(null);

    if (!authUser) {
      setPosts([]);
      setLoading(false);
      return;
    }

    const uid = authUser.uid;
    setLoading(true);

    // Show already-cached own posts immediately while Firebase connects
    void buildAuthorPostsList(uid, null)
      .then((cached) => {
        if (!mountedRef.current) return;
        if (cached.length > 0) {
          setPosts(cached);
        }
      })
      .catch(() => {});

    if (!isRealtimeDbConfigured()) {
      void buildAuthorPostsList(uid, null)
        .then((cached) => {
          if (!mountedRef.current) return;
          setPosts(cached);
          setLoading(false);
        })
        .catch(() => {
          if (!mountedRef.current) return;
          setLoading(false);
        });
      return;
    }

    const unsub = subscribeAuthorizedAuthorPosts(
      uid,
      (remotePosts) => {
        setError(null);
        void syncRemoteRecords(uid, remotePosts);
      },
      (err) => {
        if (!mountedRef.current) return;
        setError(friendlyRealtimeError(err));
        setLoading(false);
        setRefreshing(false);
      },
    );

    return unsub;
  }, [authUser, buildAuthorPostsList, syncRemoteRecords]);

  // Refresh immediately when the user creates, edits, deletes, likes, or comments on a post
  useEffect(() => {
    if (!authUser) return;
    const uid = authUser.uid;
    return subscribeUpdates((topic) => {
      if (topic === 'posts' || topic === 'profile') {
        void buildAuthorPostsList(uid, null)
          .then((items) => {
            if (!mountedRef.current) return;
            setPosts(items);
          })
          .catch(() => {});
      }
    });
  }, [authUser, buildAuthorPostsList]);

  const handleRefresh = async () => {
    if (!authUser) return;
    setRefreshing(true);
    setError(null);
    try {
      if (isRealtimeDbConfigured()) {
        const remotePosts = await fetchAuthorizedAuthorPosts(authUser.uid);
        await syncRemoteRecords(authUser.uid, remotePosts);
      } else {
        const items = await buildAuthorPostsList(authUser.uid, null);
        if (mountedRef.current) {
          setPosts(items);
        }
      }
    } catch (err) {
      if (mountedRef.current) {
        setError(friendlyRealtimeError(err));
      }
    } finally {
      if (mountedRef.current) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  };

  return (
    <div className="min-h-full w-full max-w-full overflow-x-clip">
      {/* Sticky Header */}
      <div className="sticky top-13 lg:top-0 z-20 h-13 px-3 sm:px-5 border-b border-neutral-900 bg-black/95 backdrop-blur-md flex items-center justify-between gap-3">
        <div className="flex items-center gap-2 min-w-0">
          <button
            type="button"
            onClick={onBack}
            aria-label="Back to Settings"
            className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-neutral-300 hover:text-white hover:bg-neutral-900 transition-colors shrink-0"
          >
            <ArrowLeft className="w-4 h-4" />
          </button>
          <h1 className="text-base font-semibold text-white truncate">My Posts</h1>
          {authUser && !loading && (
            <span className="text-xs text-neutral-500 tabular-nums shrink-0">
              {posts.length}
            </span>
          )}
        </div>

        {authUser && (
          <button
            type="button"
            onClick={() => void handleRefresh()}
            disabled={loading || refreshing}
            aria-label="Refresh my posts"
            className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-neutral-400 hover:text-white hover:bg-neutral-900 disabled:opacity-50 transition-colors shrink-0"
          >
            <RefreshCw className={`w-4 h-4 ${loading || refreshing ? 'animate-spin' : ''}`} />
          </button>
        )}
      </div>

      {/* Signed-out state */}
      {!authUser ? (
        <div className="py-16 px-6 text-center space-y-4">
          <div className="w-11 h-11 rounded-full bg-neutral-950 border border-neutral-800 flex items-center justify-center mx-auto">
            <FileText className="w-5 h-5 text-neutral-400" />
          </div>
          <div className="space-y-1.5">
            <p className="text-sm font-semibold text-white">Sign in to view your posts</p>
            <p className="text-xs text-neutral-500 max-w-xs mx-auto leading-relaxed">
              Log in with your account in Settings to load all posts associated with your profile.
            </p>
          </div>
          <button
            type="button"
            onClick={onBack}
            className="min-h-[40px] px-4 py-2 text-xs font-semibold bg-white text-black rounded-lg hover:bg-neutral-200 transition-colors"
          >
            Back to Settings
          </button>
        </div>
      ) : (
        <>
          {error && (
            <div
              role="alert"
              className="mx-4 my-4 border border-rose-500/40 bg-rose-950/30 rounded-xl px-4 py-3 text-xs text-rose-200 flex items-start justify-between gap-3 break-words"
            >
              <span>{error}</span>
              <button
                type="button"
                onClick={() => void handleRefresh()}
                className="text-rose-200 hover:text-white underline shrink-0"
              >
                Retry
              </button>
            </div>
          )}

          {loading && posts.length === 0 ? (
            <div className="py-16 flex items-center justify-center gap-2 text-sm text-neutral-500">
              <Loader2 className="w-4 h-4 animate-spin" />
              <span>Loading your posts…</span>
            </div>
          ) : posts.length === 0 ? (
            <div className="py-16 px-6 text-center space-y-4">
              <div className="w-11 h-11 rounded-full bg-neutral-950 border border-neutral-800 flex items-center justify-center mx-auto">
                <FileText className="w-5 h-5 text-neutral-500" />
              </div>
              <div className="space-y-1.5">
                <p className="text-sm font-medium text-neutral-200">
                  You haven&apos;t created any posts yet
                </p>
                <p className="text-xs text-neutral-500 max-w-xs mx-auto leading-relaxed">
                  Share a thought or upload a photo on Home and it will appear here automatically.
                </p>
              </div>
              {onGoHome && (
                <button
                  type="button"
                  onClick={onGoHome}
                  className="min-h-[40px] px-4 py-2 text-xs font-semibold bg-white text-black rounded-lg hover:bg-neutral-200 transition-colors"
                >
                  Create a Post
                </button>
              )}
            </div>
          ) : (
            <div className="pb-10">
              {posts.map((post) => (
                <PostCard
                  key={post.id}
                  post={post}
                  currentProfile={profile}
                  onOpenProfile={onOpenProfile}
                  onPostUpdated={(updated) =>
                    setPosts((prev) =>
                      prev.map((p) => (p.id === updated.id ? updated : p)),
                    )
                  }
                  onPostDeleted={(postId) => {
                    if (remotePostIdsRef.current) {
                      remotePostIdsRef.current.delete(postId);
                    }
                    setPosts((prev) => prev.filter((p) => p.id !== postId));
                  }}
                />
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
};
