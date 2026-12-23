import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Loader2, Music2, RefreshCw } from 'lucide-react';
import { PostComposer } from './PostComposer.tsx';
import { PostCard } from './PostCard.tsx';
import { MusicPickerPanel } from './MusicPickerPanel.tsx';
import { BannerAdSlot } from './BannerAdSlot.tsx';
import { useLocalApp } from '../contexts/LocalAppContext.tsx';
import { usePlatform } from '../contexts/PlatformContext.tsx';
import { isAdCurrentlyActive } from '../lib/adminConfig.ts';
import { subscribeUpdates } from '../lib/backgroundSync.ts';
import {
  getRawMediaBlob,
  listFriendEntries,
  listPosts,
  saveDeterministicMediaBlob,
  upsertSyncedPost,
} from '../lib/localDb.ts';
import { canViewPost } from '../lib/postPrivacy.ts';
import {
  downloadPostMediaBlob,
  isRealtimeDbConfigured,
  subscribeAuthorizedFeedPosts,
} from '../lib/realtimeDb.ts';
import type { LocalPost, LocalProfile } from '../lib/types.ts';
import { extractErrorMessage } from '../lib/utils.ts';

interface FeedViewProps {
  profile: LocalProfile;
  onOpenProfile: (id: string) => void;
}

export const FeedView: React.FC<FeedViewProps> = ({ profile, onOpenProfile }) => {
  const { authUser } = useLocalApp();
  const { platformConfig, bannerAds } = usePlatform();
  const activeAds = bannerAds.filter((ad) => isAdCurrentlyActive(ad));
  const [posts, setPosts] = useState<LocalPost[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [libraryOpen, setLibraryOpen] = useState(false);

  const authorizedRemoteIdsRef = useRef<Set<string> | null>(null);
  const remoteFriendIdsRef = useRef<Set<string>>(new Set());
  const syncSeqRef = useRef(0);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const loadPosts = useCallback(
    async (options?: { useRemoteAllowList?: boolean }) => {
      setError(null);
      try {
        const viewerId = authUser?.uid || profile.id;
        const [items, localFriendEntries] = await Promise.all([
          listPosts(),
          listFriendEntries().catch(() => []),
        ]);

        const acceptedFriendIds = new Set<string>(remoteFriendIdsRef.current);
        for (const entry of localFriendEntries) {
          if (entry.friendship.status === 'accepted') {
            acceptedFriendIds.add(entry.profile.id);
          }
        }

        const allowList = options?.useRemoteAllowList ? authorizedRemoteIdsRef.current : null;
        const visible = items.filter((post) => {
          if (allowList && post.remoteSynced && !allowList.has(post.id)) {
            return false;
          }
          return canViewPost(post, viewerId, acceptedFriendIds);
        });

        if (mountedRef.current) {
          setPosts(visible);
        }
      } catch (err) {
        if (mountedRef.current) {
          setError(extractErrorMessage(err));
        }
      } finally {
        if (mountedRef.current) {
          setLoading(false);
        }
      }
    },
    [authUser?.uid, profile.id],
  );

  useEffect(() => {
    void loadPosts();
  }, [loadPosts, profile.updatedAt]);

  useEffect(() => {
    return subscribeUpdates((topic) => {
      if (topic === 'posts' || topic === 'profile' || topic === 'friends') {
        void loadPosts();
      }
    });
  }, [loadPosts]);

  // Subscribe strictly to authorized Firebase RTDB post buckets:
  // - publicPosts (everyone, including non-friends & signed-out users)
  // - userFriendPosts/{uid} + accepted friends' userFriendPosts (accepted friends only)
  // - userPrivatePosts/{uid} + own legacy posts (owner only)
  useEffect(() => {
    authorizedRemoteIdsRef.current = null;
    remoteFriendIdsRef.current = new Set();

    if (!isRealtimeDbConfigured()) return;

    const viewerUid = authUser?.uid || null;

    const unsub = subscribeAuthorizedFeedPosts(
      viewerUid,
      (remotePosts, friendUids) => {
        const seq = (syncSeqRef.current += 1);
        remoteFriendIdsRef.current = new Set(friendUids);

        void (async () => {
          const nextIds = new Set<string>();
          for (const rec of remotePosts) {
            nextIds.add(rec.id);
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
                authorName: rec.authorName || 'Member',
                authorUsername: rec.authorUsername || 'member',
                authorAvatarMediaId:
                  viewerUid && rec.authorId === viewerUid ? profile.avatarMediaId : null,
                authorPhotoURL: rec.authorPhotoURL || null,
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
              // Keep other posts syncing smoothly
            }
          }

          if (!mountedRef.current || seq !== syncSeqRef.current) return;
          authorizedRemoteIdsRef.current = nextIds;
          await loadPosts({ useRemoteAllowList: true });
        })();
      },
      () => {
        // Keep authorized local posts visible if Firebase Realtime Database rules aren't deployed yet
      },
    );

    return unsub;
  }, [authUser?.uid, loadPosts, profile.avatarMediaId]);

  return (
    <div className="min-h-full w-full max-w-full overflow-x-clip">
      {/* Sticky Home Header */}
      <div className="sticky top-13 lg:top-0 z-20 h-13 px-4 sm:px-5 border-b border-neutral-900 bg-black/95 backdrop-blur-md flex items-center justify-between gap-3">
        <h1 className="text-base font-semibold text-white">Home</h1>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setLibraryOpen(true)}
            aria-label="Open Music Library"
            className="min-h-[36px] inline-flex items-center gap-1.5 px-2.5 rounded-lg text-xs font-medium text-neutral-300 hover:text-white hover:bg-neutral-900 transition-colors"
          >
            <Music2 className="w-4 h-4" />
            <span className="hidden sm:inline">Music Library</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setLoading(true);
              void loadPosts({ useRemoteAllowList: Boolean(authorizedRemoteIdsRef.current) });
            }}
            aria-label="Refresh feed"
            className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-neutral-400 hover:text-white hover:bg-neutral-900 transition-colors"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {/* Platform Announcement */}
      {platformConfig.announcement.enabled &&
        (platformConfig.announcement.title || platformConfig.announcement.body) && (
          <div className="border-b border-neutral-800 bg-neutral-950 px-4 py-3 sm:px-5 space-y-1">
            {platformConfig.announcement.title && (
              <div className="text-xs font-semibold uppercase tracking-wider text-white">
                {platformConfig.announcement.title}
              </div>
            )}
            {platformConfig.announcement.body && (
              <p className="text-xs text-neutral-300 leading-relaxed whitespace-pre-wrap break-words">
                {platformConfig.announcement.body}
              </p>
            )}
          </div>
        )}

      {/* Text & Photo Composer */}
      <PostComposer
        profile={profile}
        onPostCreated={(created) => {
          if (created.remoteSynced && authorizedRemoteIdsRef.current) {
            authorizedRemoteIdsRef.current.add(created.id);
          }
          setPosts((prev) => {
            const exists = prev.some((p) => p.id === created.id);
            if (exists) return prev.map((p) => (p.id === created.id ? created : p));
            return [created, ...prev];
          });
        }}
      />

      {error && (
        <div
          role="alert"
          className="mx-4 my-4 border border-rose-500/40 bg-rose-950/30 rounded-xl px-4 py-3 text-xs text-rose-200 break-words"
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
          {posts.map((post, idx) => {
            const adAfterIndex = idx === 0 ? 0 : idx % 5 === 0 ? Math.floor(idx / 5) : -1;
            const adToRender = adAfterIndex >= 0 ? activeAds[adAfterIndex] : null;
            return (
              <React.Fragment key={post.id}>
                <PostCard
                  post={post}
                  currentProfile={profile}
                  onOpenProfile={onOpenProfile}
                  onPostUpdated={(updated) =>
                    setPosts((prev) => prev.map((p) => (p.id === updated.id ? updated : p)))
                  }
                  onPostDeleted={(postId) => {
                    authorizedRemoteIdsRef.current?.delete(postId);
                    setPosts((prev) => prev.filter((p) => p.id !== postId));
                  }}
                />
                {adToRender && <BannerAdSlot ad={adToRender} />}
              </React.Fragment>
            );
          })}
          {posts.length === 0 && activeAds[0] && <BannerAdSlot ad={activeAds[0]} />}
        </div>
      )}

      {libraryOpen && (
        <MusicPickerPanel
          allowSelect={false}
          onClose={() => setLibraryOpen(false)}
          onSelect={() => setLibraryOpen(false)}
        />
      )}
    </div>
  );
};
