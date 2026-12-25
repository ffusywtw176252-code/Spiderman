import React, { useEffect, useMemo, useState } from 'react';
import {
  Check,
  Clock,
  Edit3,
  Flag,
  Loader2,
  Lock,
  MapPin,
  MessageCircle,
  Shield,
  UserCheck,
  UserMinus,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import defaultCoverImg from '../assets/images/spiderman_default_cover_1797947432025.jpg';
import { Avatar } from './Avatar.tsx';
import { CachedImage } from './CachedImage.tsx';
import { PostCard } from './PostCard.tsx';
import { ReportModal } from './ReportModal.tsx';
import { UserBadges } from './UserBadges.tsx';
import { useLocalApp } from '../contexts/LocalAppContext.tsx';
import { usePlatform } from '../contexts/PlatformContext.tsx';
import { useLiveUser, useUserDirectory } from '../contexts/UserDirectoryContext.tsx';
import { useScreenshotProtectionLock } from '../contexts/ScreenshotProtectionContext.tsx';
import { PROTECTED_CONTENT_CLASS } from '../lib/screenshotProtection.ts';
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
  acceptRealtimeFriendRequest,
  cancelRealtimeFriendRequest,
  downloadPostMediaBlob,
  downloadUserCoverBlob,
  fetchAuthorizedPostsForUser,
  friendlyRealtimeError,
  getMutualFriendUids,
  getRealtimeUserProfileDetails,
  isRealtimeDbConfigured,
  rejectRealtimeFriendRequest,
  removeRealtimeFriend,
  sendRealtimeFriendRequest,
  subscribeFriends,
  subscribeIncomingRequests,
  subscribeRealtimeUser,
  subscribeSentRequests,
} from '../lib/realtimeDb.ts';
import type {
  LocalFriendship,
  LocalPost,
  LocalProfile,
  ProfileThemeId,
  ProfileVisibility,
  RealtimeUserProfile,
} from '../lib/types.ts';

interface UserProfileModalProps {
  targetId: string;
  currentProfile: LocalProfile;
  onClose: () => void;
  onMessagePeer?: (id: string) => void;
  onOpenProfile?: (id: string) => void;
  onEditProfile?: () => void;
  onChanged?: () => void;
}

const MutualFriendChip: React.FC<{
  uid: string;
  onOpen: (uid: string) => void;
}> = ({ uid, onOpen }) => {
  const { user } = useLiveUser(uid);
  const displayName = user?.displayName || 'Member';
  return (
    <button
      type="button"
      onClick={() => onOpen(uid)}
      className="flex items-center gap-2 pr-3 pl-1 py-1 rounded-full bg-neutral-950 border border-neutral-800 hover:border-neutral-600 transition-colors max-w-full"
    >
      <Avatar userId={uid} name={displayName} size="xs" />
      <span className="text-xs text-neutral-200 truncate">{displayName}</span>
    </button>
  );
};

export const UserProfileModal: React.FC<UserProfileModalProps> = ({
  targetId,
  currentProfile,
  onClose,
  onMessagePeer,
  onOpenProfile,
  onEditProfile,
  onChanged,
}) => {
  const { authUser } = useLocalApp();
  const { isSuperAdmin, getBadge } = usePlatform();
  const { ensureSubscribed } = useUserDirectory();
  const targetBadge = getBadge(targetId);
  const targetPremiumActive = isBadgePremiumActive(targetBadge);
  const viewerId = authUser?.uid || currentProfile.id;
  const isSelf =
    targetId === currentProfile.id || Boolean(authUser?.uid && targetId === authUser.uid);

  const [profile, setProfile] = useState<LocalProfile | null>(isSelf ? currentProfile : null);
  const [rtUser, setRtUser] = useState<RealtimeUserProfile | null>(null);
  const [profileDetails, setProfileDetails] = useState<{ bio: string; location: string } | null>(
    null,
  );
  const [coverUrl, setCoverUrl] = useState<string | null>(null);
  const [profileTheme, setProfileTheme] = useState<ProfileThemeId>('obsidian');
  const [posts, setPosts] = useState<LocalPost[]>([]);
  const [localFriendship, setLocalFriendship] = useState<LocalFriendship | null>(null);

  // Realtime friendship state
  const [myFriendUids, setMyFriendUids] = useState<string[]>([]);
  const [hasRtIncoming, setHasRtIncoming] = useState(false);
  const [hasRtSent, setHasRtSent] = useState(false);
  const [mutualFriendUids, setMutualFriendUids] = useState<string[]>([]);

  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [confirmUnfriend, setConfirmUnfriend] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionNotice, setActionNotice] = useState<string | null>(null);
  const [showReportModal, setShowReportModal] = useState(false);

  const useRealtimeMode = Boolean(
    authUser?.uid && isRealtimeDbConfigured() && !targetId.startsWith('local_'),
  );
  const isRtFriend = myFriendUids.includes(targetId);

  // Subscribe to target RTDB user record (works even when signed out if rules permit)
  useEffect(() => {
    if (!isRealtimeDbConfigured() || targetId.startsWith('local_')) {
      setRtUser(null);
      return;
    }
    ensureSubscribed(targetId);
    const unsub = subscribeRealtimeUser(targetId, (next) => {
      setRtUser(next);
      if (next?.profileTheme) setProfileTheme(next.profileTheme);
      if (!next) return;
      if (isSelf) return;
      setProfile((prev) =>
        prev
          ? {
              ...prev,
              displayName: next.displayName || prev.displayName,
              username: next.username || prev.username,
              bio: prev.bio,
              location: prev.location,
              avatarRemoteUrl: next.photoURL || undefined,
            }
          : {
              id: next.uid,
              displayName: next.displayName || 'Member',
              username: next.username || 'member',
              bio: '',
              location: '',
              avatarMediaId: null,
              avatarRemoteUrl: next.photoURL || undefined,
              coverMediaId: null,
              isSelf: false,
              isDemo: false,
              createdAt: next.createdAt || next.updatedAt,
              updatedAt: next.updatedAt,
            },
      );
    });
    return unsub;
  }, [targetId, isSelf, ensureSubscribed]);

  // Subscribe to my RTDB friendships & requests for accurate real-time button states
  useEffect(() => {
    if (!useRealtimeMode || !authUser?.uid || isSelf) {
      setMyFriendUids([]);
      setHasRtIncoming(false);
      setHasRtSent(false);
      return;
    }

    const unsubFriends = subscribeFriends(
      authUser.uid,
      (friends) => setMyFriendUids(friends.map((f) => f.friendUid)),
      () => {},
    );
    const unsubIn = subscribeIncomingRequests(
      authUser.uid,
      (reqs) => setHasRtIncoming(reqs.some((r) => r.fromUid === targetId)),
      () => {},
    );
    const unsubOut = subscribeSentRequests(
      authUser.uid,
      (reqs) => setHasRtSent(reqs.some((r) => r.toUid === targetId)),
      () => {},
    );

    return () => {
      unsubFriends();
      unsubIn();
      unsubOut();
    };
  }, [useRealtimeMode, authUser?.uid, targetId, isSelf]);

  const effectiveVisibility: ProfileVisibility = rtUser?.profileVisibility || 'public';
  const isProtectedProfile = !isSelf && Boolean(rtUser?.screenshotProtection);
  useScreenshotProtectionLock(`profile:${targetId}`, isProtectedProfile);
  const canViewProtectedProfile = useMemo(() => {
    if (isSelf || isSuperAdmin) return true;
    if (effectiveVisibility === 'public') return true;
    if (effectiveVisibility === 'friends') return isRtFriend || localFriendship?.status === 'accepted';
    return false;
  }, [isSelf, isSuperAdmin, effectiveVisibility, isRtFriend, localFriendship?.status]);

  // Load protected profile details (bio, location) via RTDB rules
  useEffect(() => {
    if (!isRealtimeDbConfigured() || targetId.startsWith('local_')) {
      setProfileDetails(null);
      return;
    }
    if (isSelf) {
      setProfileDetails({
        bio: currentProfile.bio || rtUser?.bio || '',
        location: currentProfile.location || rtUser?.location || '',
      });
      return;
    }
    if (!canViewProtectedProfile) {
      setProfileDetails(null);
      return;
    }

    let active = true;
    void getRealtimeUserProfileDetails(targetId).then((details) => {
      if (!active) return;
      if (details) {
        setProfileDetails({
          bio: details.bio || '',
          location: details.location || '',
        });
      } else if (effectiveVisibility === 'public' && rtUser) {
        // Backward compatibility for existing accounts written before userProfileDetails existed
        setProfileDetails({
          bio: rtUser.bio || '',
          location: rtUser.location || '',
        });
      } else {
        setProfileDetails(null);
      }
    });

    return () => {
      active = false;
    };
  }, [
    targetId,
    isSelf,
    currentProfile.bio,
    currentProfile.location,
    canViewProtectedProfile,
    effectiveVisibility,
    rtUser?.bio,
    rtUser?.location,
    rtUser?.updatedAt,
  ]);

  // Load remote cover photo respecting profile visibility & coverVersion
  useEffect(() => {
    let active = true;
    let createdObjUrl: string | null = null;

    if (!canViewProtectedProfile || !isRealtimeDbConfigured() || targetId.startsWith('local_')) {
      setCoverUrl(null);
      return;
    }

    const coverVersion = Number(rtUser?.coverVersion || 0);
    if (!rtUser?.hasCover || coverVersion <= 0) {
      setCoverUrl(null);
      return;
    }

    const cacheKey = `rt_cover_${targetId}_${coverVersion}`;
    void (async () => {
      try {
        const cached = await getRawMediaBlob(cacheKey);
        if (cached?.blob) {
          if (!active) return;
          createdObjUrl = URL.createObjectURL(cached.blob);
          setCoverUrl(createdObjUrl);
          return;
        }
        const downloaded = await downloadUserCoverBlob(targetId);
        if (!downloaded || !active) return;
        const effectiveKey = `rt_cover_${targetId}_${downloaded.version || coverVersion}`;
        await saveDeterministicMediaBlob(effectiveKey, downloaded.blob, 'cover').catch(() => {});
        if (!active) return;
        createdObjUrl = URL.createObjectURL(downloaded.blob);
        setCoverUrl(createdObjUrl);
      } catch {
        if (active) setCoverUrl(null);
      }
    })();

    return () => {
      active = false;
      if (createdObjUrl) URL.revokeObjectURL(createdObjUrl);
    };
  }, [targetId, canViewProtectedProfile, rtUser?.hasCover, rtUser?.coverVersion]);

  // Load mutual friends
  useEffect(() => {
    if (
      isSelf ||
      !authUser?.uid ||
      !isRealtimeDbConfigured() ||
      effectiveVisibility === 'private' ||
      myFriendUids.length === 0
    ) {
      setMutualFriendUids([]);
      return;
    }
    let active = true;
    void getMutualFriendUids(authUser.uid, targetId, myFriendUids).then((ids) => {
      if (!active) return;
      ids.forEach((id) => ensureSubscribed(id));
      setMutualFriendUids(ids);
    });
    return () => {
      active = false;
    };
  }, [isSelf, authUser?.uid, targetId, myFriendUids, effectiveVisibility, ensureSubscribed]);

  // Load local profile fallback and authorized posts
  useEffect(() => {
    let active = true;
    setLoading(true);
    setActionError(null);
    setActionNotice(null);
    setConfirmUnfriend(false);

    void (async () => {
      try {
        const [localProf, localPosts, entries] = await Promise.all([
          isSelf ? Promise.resolve(currentProfile) : getProfile(targetId),
          listPosts(targetId),
          !isSelf ? listFriendEntries() : Promise.resolve([]),
        ]);

        if (!active) return;

        const match = entries.find((e) => e.profile.id === targetId);
        const isAcceptedFriend = isRtFriend || match?.friendship.status === 'accepted';
        const friendIds = new Set<string>(isAcceptedFriend ? [targetId] : []);

        if (localProf || isSelf) {
          setProfile(localProf);
        }
        setLocalFriendship(match?.friendship || null);

        const authorizedRemoteIds = new Set<string>();
        let loadedFromRemote = false;

        if (isRealtimeDbConfigured() && !targetId.startsWith('local_')) {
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
  }, [targetId, currentProfile, isSelf, authUser?.uid, viewerId, isRtFriend]);

  const handleRtAction = async (
    action: 'send' | 'cancel' | 'accept' | 'reject' | 'unfriend',
  ) => {
    if (!authUser?.uid) return;
    setBusy(true);
    setActionError(null);
    setActionNotice(null);
    try {
      if (action === 'send') {
        await sendRealtimeFriendRequest(authUser.uid, targetId);
        setActionNotice('Friend request sent.');
      } else if (action === 'cancel') {
        await cancelRealtimeFriendRequest(authUser.uid, targetId);
        setActionNotice('Friend request canceled.');
      } else if (action === 'accept') {
        await acceptRealtimeFriendRequest(authUser.uid, targetId);
        setActionNotice('You are now friends.');
      } else if (action === 'reject') {
        await rejectRealtimeFriendRequest(authUser.uid, targetId);
        setActionNotice('Friend request declined.');
      } else if (action === 'unfriend') {
        await removeRealtimeFriend(authUser.uid, targetId);
        setConfirmUnfriend(false);
        setActionNotice('Friend removed.');
      }
      onChanged?.();
    } catch (err) {
      setActionError(friendlyRealtimeError(err));
    } finally {
      setBusy(false);
    }
  };

  const handleLocalAction = async (action: 'accept' | 'reject' | 'remove') => {
    if (!localFriendship) return;
    setBusy(true);
    try {
      if (action === 'accept') {
        const updated = await updateFriendshipStatus(localFriendship.id, 'accepted');
        setLocalFriendship(updated);
      } else if (action === 'reject') {
        const updated = await updateFriendshipStatus(localFriendship.id, 'declined');
        setLocalFriendship(updated);
      } else {
        await removeFriendship(localFriendship.id);
        setLocalFriendship(null);
      }
      onChanged?.();
    } finally {
      setBusy(false);
    }
  };

  const themeMeta = getProfileThemeMeta(targetPremiumActive ? profileTheme : 'obsidian');
  const displayName = rtUser?.displayName || profile?.displayName || 'Member';
  const username = rtUser?.username || profile?.username || 'member';
  const displayedBio = isSelf
    ? currentProfile.bio || rtUser?.bio || ''
    : canViewProtectedProfile
      ? profileDetails?.bio || ''
      : '';
  const displayedLocation = isSelf
    ? currentProfile.location || rtUser?.location || ''
    : canViewProtectedProfile
      ? profileDetails?.location || ''
      : '';
  const allowsRequests = rtUser?.allowFriendRequests !== false;

  const hasProfileToRender = Boolean(profile || rtUser);

  const renderFriendshipActions = () => {
    if (isSelf) {
      if (!onEditProfile) return null;
      return (
        <button
          type="button"
          onClick={onEditProfile}
          className="min-h-[38px] inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold border border-neutral-700 bg-neutral-950 text-white rounded-lg hover:bg-neutral-900 transition-colors"
        >
          <Edit3 className="w-3.5 h-3.5" />
          <span>Edit Profile</span>
        </button>
      );
    }

    if (useRealtimeMode) {
      if (isRtFriend) {
        return (
          <div className="flex flex-wrap items-center justify-end gap-2">
            <span className="min-h-[34px] inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium rounded-lg border border-emerald-500/30 bg-emerald-950/40 text-emerald-300">
              <UserCheck className="w-3.5 h-3.5" />
              <span>Friends</span>
            </span>
            {onMessagePeer && (
              <button
                type="button"
                onClick={() => {
                  onMessagePeer(targetId);
                  onClose();
                }}
                className="min-h-[38px] inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold bg-white text-black rounded-lg hover:bg-neutral-200 transition-colors"
              >
                <MessageCircle className="w-3.5 h-3.5" />
                <span>Message</span>
              </button>
            )}
            {confirmUnfriend ? (
              <div className="inline-flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleRtAction('unfriend')}
                  className="min-h-[38px] px-3 py-1.5 text-xs font-semibold rounded-lg bg-rose-600 text-white hover:bg-rose-500 disabled:opacity-50"
                >
                  Confirm
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setConfirmUnfriend(false)}
                  className="min-h-[38px] px-2.5 py-1.5 text-xs rounded-lg border border-neutral-800 text-neutral-300 hover:bg-neutral-900"
                >
                  Cancel
                </button>
              </div>
            ) : (
              <button
                type="button"
                disabled={busy}
                onClick={() => setConfirmUnfriend(true)}
                className="min-h-[38px] inline-flex items-center gap-1.5 px-3 py-1.5 text-xs text-neutral-300 border border-neutral-800 rounded-lg hover:text-rose-400 hover:border-rose-500/40 disabled:opacity-50 transition-colors"
              >
                <UserMinus className="w-3.5 h-3.5" />
                <span>Unfriend</span>
              </button>
            )}
          </div>
        );
      }

      if (hasRtIncoming) {
        return (
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleRtAction('accept')}
              className="min-h-[38px] inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold bg-white text-black rounded-lg hover:bg-neutral-200 disabled:opacity-50"
            >
              {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
              <span>Accept</span>
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleRtAction('reject')}
              className="min-h-[38px] px-3.5 py-1.5 text-xs font-medium border border-neutral-800 text-neutral-300 rounded-lg hover:bg-neutral-900 disabled:opacity-50"
            >
              Reject
            </button>
          </div>
        );
      }

      if (hasRtSent) {
        return (
          <div className="flex items-center gap-2">
            <span className="min-h-[38px] inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-neutral-700 bg-neutral-950 text-neutral-200">
              <Clock className="w-3.5 h-3.5" />
              <span>Request Sent</span>
            </span>
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleRtAction('cancel')}
              className="min-h-[38px] px-3 py-1.5 text-xs rounded-lg border border-neutral-800 text-neutral-400 hover:text-rose-300 hover:border-rose-500/40 disabled:opacity-50"
            >
              Cancel
            </button>
          </div>
        );
      }

      if (!allowsRequests) {
        return (
          <span className="min-h-[36px] inline-flex items-center gap-1.5 px-3 py-1.5 text-[11px] rounded-lg border border-neutral-800 bg-neutral-950 text-neutral-400">
            <Lock className="w-3.5 h-3.5" />
            <span>Requests off</span>
          </span>
        );
      }

      return (
        <button
          type="button"
          disabled={busy}
          onClick={() => void handleRtAction('send')}
          className="min-h-[38px] inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-semibold bg-white text-black rounded-lg hover:bg-neutral-200 disabled:opacity-50 transition-colors"
        >
          {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <UserPlus className="w-3.5 h-3.5" />}
          <span>Add Friend</span>
        </button>
      );
    }

    // Local fallback when not signed into Firebase
    if (localFriendship) {
      return (
        <div className="flex items-center gap-2">
          {localFriendship.status === 'pending_in' && (
            <>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleLocalAction('accept')}
                className="min-h-[38px] inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold bg-white text-black rounded-lg hover:bg-neutral-200 disabled:opacity-50"
              >
                <Check className="w-3.5 h-3.5" />
                <span>Accept</span>
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleLocalAction('reject')}
                className="min-h-[38px] px-3.5 py-1.5 text-xs font-medium border border-neutral-800 text-neutral-300 rounded-lg hover:bg-neutral-900 disabled:opacity-50"
              >
                Reject
              </button>
            </>
          )}
          {localFriendship.status === 'accepted' && (
            <>
              {onMessagePeer && (
                <button
                  type="button"
                  onClick={() => {
                    onMessagePeer(targetId);
                    onClose();
                  }}
                  className="min-h-[38px] inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold bg-white text-black rounded-lg hover:bg-neutral-200"
                >
                  <MessageCircle className="w-3.5 h-3.5" />
                  <span>Message</span>
                </button>
              )}
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleLocalAction('remove')}
                className="min-h-[38px] inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs text-neutral-300 border border-neutral-800 rounded-lg hover:text-rose-400 hover:border-rose-500/40 disabled:opacity-50"
              >
                <UserMinus className="w-3.5 h-3.5" />
                <span>Remove</span>
              </button>
            </>
          )}
        </div>
      );
    }

    return null;
  };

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
          <h2 className="text-sm font-semibold text-white truncate">{displayName}</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close profile"
            className="p-2 text-neutral-400 hover:text-white rounded-lg"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {loading && !hasProfileToRender ? (
          <div className="py-16 flex items-center justify-center gap-2 text-sm text-neutral-500">
            <Loader2 className="w-4 h-4 animate-spin" />
            <span>Loading profile…</span>
          </div>
        ) : !hasProfileToRender ? (
          <div className="py-16 text-center text-sm text-neutral-500">
            This profile is no longer available.
          </div>
        ) : (
          <div className="flex-1">
            <div
              className={`h-36 sm:h-44 bg-gradient-to-b ${themeMeta.headerAccentClass} border-b border-neutral-900 overflow-hidden ${
                isProtectedProfile ? PROTECTED_CONTENT_CLASS : ''
              }`}
              onContextMenu={isProtectedProfile ? (e) => e.preventDefault() : undefined}
              onDragStart={isProtectedProfile ? (e) => e.preventDefault() : undefined}
            >
              {canViewProtectedProfile && coverUrl ? (
                <img
                  src={coverUrl}
                  alt="Cover"
                  draggable={!isProtectedProfile}
                  className="w-full h-full object-cover opacity-90"
                />
              ) : (
                <CachedImage
                  mediaId={canViewProtectedProfile ? profile?.coverMediaId : null}
                  fallbackSrc={defaultCoverImg}
                  alt="Cover"
                  className="w-full h-full object-cover opacity-80"
                />
              )}
            </div>

            <div className="px-5 pb-5 space-y-3 border-b border-neutral-900">
              <div className="-mt-10 flex items-end justify-between gap-3 flex-wrap">
                <div
                  className={isProtectedProfile ? PROTECTED_CONTENT_CLASS : undefined}
                  onContextMenu={isProtectedProfile ? (e) => e.preventDefault() : undefined}
                  onDragStart={isProtectedProfile ? (e) => e.preventDefault() : undefined}
                >
                  <Avatar
                    userId={targetId}
                    mediaId={isSelf ? currentProfile.avatarMediaId : profile?.avatarMediaId}
                    remoteUrl={isSelf ? currentProfile.avatarRemoteUrl : profile?.avatarRemoteUrl || null}
                    name={displayName}
                    size="xl"
                    className={`border-4 border-black ${targetPremiumActive ? `ring-2 ${themeMeta.ringClass}` : ''}`}
                  />
                </div>
                {renderFriendshipActions()}
              </div>

              {actionError && (
                <p
                  role="alert"
                  className="text-xs text-rose-300 bg-rose-950/30 border border-rose-500/30 rounded-lg px-3 py-2"
                >
                  {actionError}
                </p>
              )}

              {actionNotice && (
                <p className="text-xs text-emerald-300 flex items-center gap-1.5">
                  <Check className="w-3.5 h-3.5" />
                  <span>{actionNotice}</span>
                </p>
              )}

              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <h3 className="text-lg font-semibold text-white flex items-center gap-2 flex-wrap">
                    <span>{displayName}</span>
                    <UserBadges badge={targetBadge} showLabels />
                  </h3>
                  <p className="text-xs text-neutral-500">@{username}</p>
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

              {isProtectedProfile && (
                <p className="inline-flex items-center gap-1.5 text-[11px] text-neutral-400">
                  <Shield className="w-3.5 h-3.5 text-neutral-500 shrink-0" />
                  <span>Screenshot protection is enabled for this profile.</span>
                </p>
              )}

              {!canViewProtectedProfile ? (
                <div className="flex items-start gap-2.5 rounded-xl border border-neutral-800 bg-neutral-950 px-3.5 py-3 text-xs text-neutral-400">
                  <Lock className="w-4 h-4 text-neutral-500 shrink-0 mt-0.5" />
                  <div>
                    <div className="font-medium text-neutral-200">
                      {effectiveVisibility === 'friends'
                        ? 'Friends-only profile'
                        : 'Private profile'}
                    </div>
                    <p className="mt-0.5">
                      {effectiveVisibility === 'friends'
                        ? 'Connect as friends to view this user’s cover photo, bio, and friends-only posts.'
                        : 'This user keeps their profile details private. Only their public posts are visible.'}
                    </p>
                  </div>
                </div>
              ) : (
                <>
                  {displayedBio && (
                    <p className="text-sm text-neutral-300 leading-relaxed whitespace-pre-wrap">
                      {displayedBio}
                    </p>
                  )}

                  {displayedLocation && (
                    <div className="flex items-center gap-1.5 text-xs text-neutral-500">
                      <MapPin className="w-3.5 h-3.5" />
                      <span>{displayedLocation}</span>
                    </div>
                  )}
                </>
              )}

              {!isSelf && mutualFriendUids.length > 0 && (
                <div className="pt-2 space-y-2">
                  <div className="flex items-center gap-1.5 text-[11px] font-medium text-neutral-400">
                    <Users className="w-3.5 h-3.5" />
                    <span>
                      {mutualFriendUids.length}{' '}
                      {mutualFriendUids.length === 1 ? 'mutual friend' : 'mutual friends'}
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {mutualFriendUids.slice(0, 6).map((fUid) => (
                      <MutualFriendChip
                        key={fUid}
                        uid={fUid}
                        onOpen={(id) => onOpenProfile?.(id)}
                      />
                    ))}
                  </div>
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
                    onOpenProfile={(id) => onOpenProfile?.(id)}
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

      {showReportModal && authUser && (
        <ReportModal
          reporterUid={authUser.uid}
          targetType="user"
          targetId={targetId}
          targetLabel={`@${username}`}
          onClose={() => setShowReportModal(false)}
        />
      )}
    </div>
  );
};
