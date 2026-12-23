import React, { useEffect, useState } from 'react';
import { Check, Flag, Loader2, MapPin, MessageCircle, Trash2, X } from 'lucide-react';
import defaultCoverImg from '../assets/images/spiderman_default_cover_1797947432025.jpg';
import { Avatar } from './Avatar.tsx';
import { CachedImage } from './CachedImage.tsx';
import { PostCard } from './PostCard.tsx';
import { ReportModal } from './ReportModal.tsx';
import { UserBadges } from './UserBadges.tsx';
import { useLocalApp } from '../contexts/LocalAppContext.tsx';
import { usePlatform } from '../contexts/PlatformContext.tsx';
import { getProfileThemeMeta, isBadgePremiumActive } from '../lib/adminConfig.ts';
import {
  getProfile,
  getRawMediaBlob,
  listFriendEntries,
  listPosts,
  removeFriendship,
  saveDeterministicMediaBlob,
  updateFriendshipStatus,
  upsertSyncedPost,
} from '../lib/localDb.ts';
import { canViewPost } from '../lib/postPrivacy.ts';
import {
  downloadPostMediaBlob,
  fetchAuthorizedPostsForUser,
  isRealtimeDbConfigured,
  isRealtimeFriend,
  subscribeRealtimeUser,
} from '../lib/realtimeDb.ts';
import type { LocalFriendship, LocalPost, LocalProfile, ProfileThemeId } from '../lib/types.ts';

interface UserProfileModalProps {
  targetId: string;
  currentProfile: LocalProfile;
  onClose: () => void;
  onMessagePeer?: (id: string) => void;
  onChanged?: () => void;
}

export const UserProfileModal: React.FC<UserProfileModalProps> = ({
  targetId,
  currentProfile,
  onClose,
  onMessagePeer,
  onChanged,
}) => {
  const { authUser } = useLocalApp();
  const { getBadge } = usePlatform();
  const targetBadge = getBadge(targetId);
  const targetPremiumActive = isBadgePremiumActive(targetBadge);
  const viewerId = authUser?.uid || currentProfile.id;
  const isSelf =
    targetId === currentProfile.id || Boolean(authUser?.uid && targetId === authUser.uid);

  const [profile, setProfile] = useState<LocalProfile | null>(isSelf ? currentProfile : null);
  const [profileTheme, setProfileTheme] = useState<ProfileThemeId>('obsidian');
  const [posts, setPosts] = useState<LocalPost[]>([]);
  const [friendship, setFriendship] = useState<LocalFriendship | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [showReportModal, setShowReportModal] = useState(false);

  useEffect(() => {
    let active = true;
    setLoading(true);

    void (async () => {
      try {
        const [localProf, localPosts, entries, rtIsFriend] = await Promise.all([
          isSelf ? Promise.resolve(currentProfile) : getProfile(targetId),
          listPosts(targetId),
          !isSelf ? listFriendEntries() : Promise.resolve([]),
          !isSelf && authUser && isRealtimeDbConfigured()
            ? isRealtimeFriend(authUser.uid, targetId)
            : Promise.resolve(false),
        ]);

        if (!active) return;

        const match = entries.find((e) => e.profile.id === targetId);
        const isAcceptedFriend = rtIsFriend || match?.friendship.status === 'accepted';
        const friendIds = new Set<string>(isAcceptedFriend ? [targetId] : []);

        setProfile(localProf);
        setFriendship(match?.friendship || null);

        const authorizedRemoteIds = new Set<string>();
        let loadedFromRemote = false;

        if (isRealtimeDbConfigured()) {
          try {
            const remotePosts = await fetchAuthorizedPostsForUser(
              targetId,
              authUser?.uid || null,
              isAcceptedFriend,
            );
            loadedFromRemote = true;
            for (const rec of remotePosts) {
              authorizedRemoteIds.add(rec.id);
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
                  authorName: rec.authorName || localProf?.displayName || 'Member',
                  authorUsername: rec.authorUsername || localProf?.username || 'member',
                  authorAvatarMediaId: isSelf ? currentProfile.avatarMediaId : null,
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
                // Keep loading remaining posts
              }
            }
          } catch {
            // Fall back to strictly filtered local cache
          }
        }

        const refreshedLocal = loadedFromRemote ? await listPosts(targetId) : localPosts;
        if (!active) return;

        const visiblePosts = refreshedLocal.filter((post) => {
          if (loadedFromRemote && post.remoteSynced && !authorizedRemoteIds.has(post.id)) {
            return false;
          }
          return canViewPost(post, viewerId, friendIds);
        });
        setPosts(visiblePosts);
      } finally {
        if (active) setLoading(false);
      }
    })();

    return () => {
      active = false;
    };
  }, [targetId, currentProfile, isSelf, authUser, viewerId]);

  // Hydrate profile metadata & active theme from RTDB
  useEffect(() => {
    if (!authUser || !isRealtimeDbConfigured()) return;
    const unsub = subscribeRealtimeUser(targetId, (rtUser) => {
      if (!rtUser) return;
      if (rtUser.profileTheme) setProfileTheme(rtUser.profileTheme);
      if (isSelf) return;
      setProfile((prev) =>
        prev
          ? {
              ...prev,
              displayName: rtUser.displayName || prev.displayName,
              username: rtUser.username || prev.username,
              bio: rtUser.bio ?? prev.bio,
              avatarRemoteUrl: rtUser.photoURL || prev.avatarRemoteUrl,
            }
          : {
              id: rtUser.uid,
              displayName: rtUser.displayName || 'Member',
              username: rtUser.username || 'member',
              bio: rtUser.bio || '',
              location: '',
              avatarMediaId: null,
              avatarRemoteUrl: rtUser.photoURL || undefined,
              coverMediaId: null,
              isSelf: false,
              isDemo: false,
              createdAt: rtUser.createdAt || rtUser.updatedAt,
              updatedAt: rtUser.updatedAt,
            },
      );
    });
    return unsub;
  }, [isSelf, authUser, targetId]);

  const handleAction = async (action: 'accept' | 'reject' | 'remove') => {
    if (!friendship) return;
    setBusy(true);
    try {
      if (action === 'accept') {
        const updated = await updateFriendshipStatus(friendship.id, 'accepted');
        setFriendship(updated);
      } else if (action === 'reject') {
        const updated = await updateFriendshipStatus(friendship.id, 'declined');
        setFriendship(updated);
      } else {
        await removeFriendship(friendship.id);
        setFriendship(null);
      }
      onChanged?.();
    } finally {
      setBusy(false);
    }
  };

  const themeMeta = getProfileThemeMeta(targetPremiumActive ? profileTheme : 'obsidian');

  return (
    <div
      className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        className={`w-full h-full sm:h-auto sm:max-h-[90vh] sm:max-w-xl bg-black border-0 sm:border ${themeMeta.borderClass} sm:rounded-2xl overflow-y-auto flex flex-col`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sticky top-0 z-10 h-13 px-4 border-b border-neutral-900 bg-black/95 backdrop-blur-md flex items-center justify-between">
          <h2 className="text-sm font-semibold text-white truncate">
            {profile?.displayName || 'Profile'}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close profile"
            className="p-2 text-neutral-400 hover:text-white rounded-lg"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {loading ? (
          <div className="py-16 flex items-center justify-center gap-2 text-sm text-neutral-500">
            <Loader2 className="w-4 h-4 animate-spin" />
            Loading profile…
          </div>
        ) : !profile ? (
          <div className="py-16 text-center text-sm text-neutral-500">
            This profile is no longer available.
          </div>
        ) : (
          <div className="flex-1">
            <div
              className={`h-36 bg-gradient-to-b ${themeMeta.headerAccentClass} border-b border-neutral-900 overflow-hidden`}
            >
              <CachedImage
                mediaId={profile.coverMediaId}
                fallbackSrc={defaultCoverImg}
                alt="Cover"
                className="w-full h-full object-cover opacity-85"
              />
            </div>

            <div className="px-5 pb-5 space-y-3 border-b border-neutral-900">
              <div className="-mt-10 flex items-end justify-between gap-3">
                <Avatar
                  mediaId={profile.avatarMediaId}
                  remoteUrl={isSelf ? currentProfile.avatarRemoteUrl : profile.avatarRemoteUrl || null}
                  name={profile.displayName}
                  size="xl"
                  className={`border-4 border-black ${targetPremiumActive ? `ring-2 ${themeMeta.ringClass}` : ''}`}
                />
                {!isSelf && friendship && (
                  <div className="flex items-center gap-2">
                    {friendship.status === 'pending_in' && (
                      <>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleAction('accept')}
                          className="min-h-[38px] inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold bg-white text-black rounded-lg hover:bg-neutral-200 disabled:opacity-50"
                        >
                          <Check className="w-3.5 h-3.5" />
                          Accept
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleAction('reject')}
                          className="min-h-[38px] px-3.5 py-1.5 text-xs font-medium border border-neutral-800 text-neutral-300 rounded-lg hover:bg-neutral-900 disabled:opacity-50"
                        >
                          Reject
                        </button>
                      </>
                    )}
                    {friendship.status === 'accepted' && (
                      <>
                        {onMessagePeer && (
                          <button
                            type="button"
                            onClick={() => {
                              onMessagePeer(profile.id);
                              onClose();
                            }}
                            className="min-h-[38px] inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold bg-white text-black rounded-lg hover:bg-neutral-200"
                          >
                            <MessageCircle className="w-3.5 h-3.5" />
                            Message
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleAction('remove')}
                          className="min-h-[38px] inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs text-neutral-300 border border-neutral-800 rounded-lg hover:text-rose-400 hover:border-rose-500/40 disabled:opacity-50"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          Remove
                        </button>
                      </>
                    )}
                  </div>
                )}
              </div>

              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <h3 className="text-lg font-semibold text-white flex items-center gap-2 flex-wrap">
                    <span>{profile.displayName}</span>
                    <UserBadges badge={targetBadge} showLabels />
                  </h3>
                  <p className="text-xs text-neutral-500">@{profile.username}</p>
                </div>
                {!isSelf && authUser && (
                  <button
                    type="button"
                    onClick={() => setShowReportModal(true)}
                    className="min-h-[34px] inline-flex items-center gap-1.5 px-3 rounded-lg border border-neutral-800 text-xs text-neutral-400 hover:text-amber-300 hover:border-amber-500/40 shrink-0"
                  >
                    <Flag className="w-3.5 h-3.5" />
                    <span>Report</span>
                  </button>
                )}
              </div>

              {profile.bio && (
                <p className="text-sm text-neutral-300 leading-relaxed whitespace-pre-wrap">
                  {profile.bio}
                </p>
              )}

              {profile.location && (
                <div className="flex items-center gap-1.5 text-xs text-neutral-500">
                  <MapPin className="w-3.5 h-3.5" />
                  <span>{profile.location}</span>
                </div>
              )}
            </div>

            {posts.length === 0 ? (
              <p className="py-12 px-5 text-center text-xs text-neutral-500">
                No visible posts yet.
              </p>
            ) : (
              <div>
                {posts.map((post) => (
                  <PostCard
                    key={post.id}
                    post={post}
                    currentProfile={currentProfile}
                    onPostUpdated={(updated) =>
                      setPosts((prev) => prev.map((p) => (p.id === updated.id ? updated : p)))
                    }
                    onPostDeleted={(postId) => {
                      setPosts((prev) => prev.filter((p) => p.id !== postId));
                      onChanged?.();
                    }}
                  />
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {showReportModal && authUser && profile && (
        <ReportModal
          reporterUid={authUser.uid}
          targetType="user"
          targetId={profile.id}
          targetLabel={`@${profile.username}`}
          onClose={() => setShowReportModal(false)}
        />
      )}
    </div>
  );
};
