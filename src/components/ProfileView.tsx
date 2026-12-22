import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  Camera,
  Check,
  Database,
  ExternalLink,
  Loader2,
  MapPin,
  MessageCircle,
  Trash2,
  UserCheck,
  UserMinus,
  UserPlus,
  X,
} from 'lucide-react';
import { Avatar } from './Avatar.tsx';
import { CachedImage } from './CachedImage.tsx';
import { PostCard } from './PostCard.tsx';
import {
  checkIsFollowing,
  fetchFriendship,
  fetchPostsPage,
  fetchPublicProfile,
  removeFriendship,
  respondFriendRequest,
  sendFriendRequest,
  toggleFollow,
  updateUserProfile,
} from '../lib/dataService.ts';
import { clearAllLocalCache, getCacheStats, type CacheStats } from '../lib/indexedCache.ts';
import { uploadMediaFile } from '../lib/media.ts';
import type { Friendship, Post, PublicProfile } from '../lib/types.ts';
import { profileEditSchema, sanitizeSafeUrl } from '../lib/validation.ts';
import { extractErrorMessage, formatBytes } from '../lib/utils.ts';

const DEFAULT_COVER = '/src/assets/images/spiderman_default_cover_1797947432025.jpg';

interface ProfileViewProps {
  targetUid: string;
  currentProfile: PublicProfile;
  onProfileUpdated: (updated: PublicProfile) => void;
  onOpenProfile: (uid: string) => void;
  onStartChat: (peer: PublicProfile) => void;
  onBack?: () => void;
}

export const ProfileView: React.FC<ProfileViewProps> = ({
  targetUid,
  currentProfile,
  onProfileUpdated,
  onOpenProfile,
  onStartChat,
  onBack,
}) => {
  const isOwn = targetUid === currentProfile.uid;
  const [profile, setProfile] = useState<PublicProfile | null>(isOwn ? currentProfile : null);
  const [posts, setPosts] = useState<Post[]>([]);
  const [loading, setLoading] = useState(!isOwn);
  const [tab, setTab] = useState<'posts' | 'photos' | 'cache'>('posts');
  const [isFollowing, setIsFollowing] = useState(false);
  const [friendship, setFriendship] = useState<Friendship | null>(null);
  const [socialBusy, setSocialBusy] = useState(false);
  const [cacheStats, setCacheStats] = useState<CacheStats | null>(null);
  const [cacheCleared, setCacheCleared] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Edit profile modal state
  const [editOpen, setEditOpen] = useState(false);
  const [displayName, setDisplayName] = useState('');
  const [username, setUsername] = useState('');
  const [bio, setBio] = useState('');
  const [website, setWebsite] = useState('');
  const [location, setLocation] = useState('');
  const [photoFile, setPhotoFile] = useState<File | null>(null);
  const [coverFile, setCoverFile] = useState<File | null>(null);
  const [saving, setSaving] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);
  const photoInputRef = useRef<HTMLInputElement>(null);
  const coverInputRef = useRef<HTMLInputElement>(null);

  const loadData = useCallback(async () => {
    setError(null);
    if (isOwn) {
      setProfile(currentProfile);
    } else {
      setLoading(true);
    }

    try {
      const [loadedProfile, postsPage] = await Promise.all([
        isOwn ? Promise.resolve(currentProfile) : fetchPublicProfile(targetUid),
        fetchPostsPage(30, null, targetUid),
      ]);
      setProfile(loadedProfile);
      setPosts(postsPage.posts);

      if (!isOwn && loadedProfile) {
        const [fol, fr] = await Promise.all([
          checkIsFollowing(currentProfile.uid, loadedProfile.uid),
          fetchFriendship(currentProfile.uid, loadedProfile.uid),
        ]);
        setIsFollowing(fol);
        setFriendship(fr);
      }

      if (isOwn) {
        const stats = await getCacheStats();
        setCacheStats(stats);
      }
    } catch (err) {
      setError(extractErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [currentProfile, isOwn, targetUid]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const openEditModal = () => {
    if (!profile) return;
    setDisplayName(profile.displayName);
    setUsername(profile.username);
    setBio(profile.bio);
    setWebsite(profile.website);
    setLocation(profile.location);
    setPhotoFile(null);
    setCoverFile(null);
    setEditError(null);
    setEditOpen(true);
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profile) return;

    const parsed = profileEditSchema.safeParse({
      displayName,
      username,
      bio,
      website,
      location,
    });
    if (!parsed.success) {
      setEditError(parsed.error.issues[0]?.message || 'Check your profile details.');
      return;
    }

    setSaving(true);
    setEditError(null);
    try {
      let nextPhotoUrl = profile.photoUrl;
      let nextCoverUrl = profile.coverUrl;

      if (photoFile) {
        const uploaded = await uploadMediaFile(photoFile, 'avatars', profile.uid, 'image');
        nextPhotoUrl = uploaded.url;
      }
      if (coverFile) {
        const uploaded = await uploadMediaFile(coverFile, 'covers', profile.uid, 'image');
        nextCoverUrl = uploaded.url;
      }

      const updated = await updateUserProfile(profile, {
        ...parsed.data,
        photoUrl: nextPhotoUrl,
        coverUrl: nextCoverUrl,
      });
      setProfile(updated);
      onProfileUpdated(updated);
      setEditOpen(false);
    } catch (err) {
      setEditError(extractErrorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  const handleFollowToggle = async () => {
    if (!profile || isOwn) return;
    setSocialBusy(true);
    try {
      const next = await toggleFollow(currentProfile, profile.uid, isFollowing);
      setIsFollowing(next);
      setProfile((prev) =>
        prev
          ? { ...prev, followersCount: Math.max(0, prev.followersCount + (next ? 1 : -1)) }
          : prev,
      );
    } catch (err) {
      setError(extractErrorMessage(err));
    } finally {
      setSocialBusy(false);
    }
  };

  const handleFriendAction = async (action: 'send' | 'accept' | 'decline' | 'remove') => {
    if (!profile || isOwn) return;
    setSocialBusy(true);
    try {
      if (action === 'send') {
        const fr = await sendFriendRequest(currentProfile, profile.uid);
        setFriendship(fr);
      } else if (action === 'accept' && friendship) {
        await respondFriendRequest(currentProfile, friendship, 'accepted');
        setFriendship({ ...friendship, status: 'accepted' });
      } else if (action === 'decline' && friendship) {
        await respondFriendRequest(currentProfile, friendship, 'declined');
        setFriendship({ ...friendship, status: 'declined' });
      } else if (action === 'remove' && friendship) {
        await removeFriendship(friendship.id);
        setFriendship(null);
      }
    } catch (err) {
      setError(extractErrorMessage(err));
    } finally {
      setSocialBusy(false);
    }
  };

  const handleClearCache = async () => {
    await clearAllLocalCache();
    setCacheStats({ imageCount: 0, imageBytes: 0, conversationCount: 0, postSnapshotCount: 0 });
    setCacheCleared(true);
    window.setTimeout(() => setCacheCleared(false), 2000);
  };

  if (loading) {
    return (
      <div className="p-12 flex items-center justify-center text-neutral-400">
        <Loader2 className="w-5 h-5 animate-spin mr-2" />
        Loading profile…
      </div>
    );
  }

  if (!profile) {
    return (
      <div className="p-12 text-center space-y-3">
        <p className="text-sm text-neutral-400">Profile not found.</p>
        {onBack && (
          <button
            type="button"
            onClick={onBack}
            className="px-4 py-2 text-xs border border-neutral-800 rounded-lg text-white hover:bg-neutral-900"
          >
            Go back
          </button>
        )}
      </div>
    );
  }

  const photoPosts = posts.filter((p) => p.mediaType === 'image' && p.mediaUrl);
  const safeWebsite = profile.website ? sanitizeSafeUrl(profile.website) : '';

  return (
    <div className="min-h-screen">
      {/* Header */}
      <div className="sticky top-0 z-20 h-14 px-4 sm:px-5 border-b border-neutral-900 bg-black/85 backdrop-blur-md flex items-center gap-3">
        {onBack && (
          <button
            type="button"
            onClick={onBack}
            aria-label="Back"
            className="p-2 -ml-2 text-neutral-400 hover:text-white rounded-lg hover:bg-neutral-900"
          >
            <ArrowLeft className="w-4 h-4" />
          </button>
        )}
        <div className="min-w-0">
          <h1 className="font-display text-base font-semibold text-white truncate">
            {profile.displayName}
          </h1>
          <p className="text-xs text-neutral-500 tabular-nums">
            {profile.postsCount} posts
          </p>
        </div>
      </div>

      {/* Cover Photo */}
      <div className="relative h-44 sm:h-52 w-full bg-neutral-950 border-b border-neutral-900 overflow-hidden">
        <CachedImage
          src={profile.coverUrl || DEFAULT_COVER}
          alt={`${profile.displayName} cover`}
          className="w-full h-full object-cover"
          enableCache={Boolean(profile.coverUrl)}
        />
      </div>

      {/* Profile Header Details */}
      <div className="px-4 sm:px-6 pb-5 border-b border-neutral-900">
        <div className="flex items-end justify-between gap-4 -mt-12 mb-4 relative z-10">
          <div className="rounded-full ring-4 ring-black">
            <Avatar
              src={profile.photoUrl}
              name={profile.displayName}
              size="xl"
              showPresence={!isOwn}
              isOnline={profile.isOnline}
            />
          </div>

          <div className="flex flex-wrap items-center gap-2 pt-14">
            {isOwn ? (
              <button
                type="button"
                onClick={openEditModal}
                className="px-4 py-2 text-xs font-semibold border border-neutral-700 text-white rounded-lg hover:bg-neutral-900 transition-colors whitespace-nowrap shrink-0"
              >
                Edit profile
              </button>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => onStartChat(profile)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium border border-neutral-700 text-white rounded-lg hover:bg-neutral-900 transition-colors whitespace-nowrap shrink-0"
                >
                  <MessageCircle className="w-3.5 h-3.5" />
                  <span>Message</span>
                </button>
                <button
                  type="button"
                  disabled={socialBusy}
                  onClick={() => void handleFollowToggle()}
                  className={`inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 ${
                    isFollowing
                      ? 'border border-neutral-700 text-neutral-200 hover:bg-neutral-900'
                      : 'bg-white text-black hover:bg-neutral-200'
                  }`}
                >
                  {isFollowing ? <UserMinus className="w-3.5 h-3.5" /> : <UserPlus className="w-3.5 h-3.5" />}
                  <span>{isFollowing ? 'Following' : 'Follow'}</span>
                </button>

                {!friendship || friendship.status === 'declined' ? (
                  <button
                    type="button"
                    disabled={socialBusy}
                    onClick={() => void handleFriendAction('send')}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium border border-neutral-800 text-neutral-300 rounded-lg hover:bg-neutral-900 transition-colors whitespace-nowrap shrink-0"
                  >
                    <UserPlus className="w-3.5 h-3.5" />
                    <span>Add friend</span>
                  </button>
                ) : friendship.status === 'accepted' ? (
                  <button
                    type="button"
                    disabled={socialBusy}
                    onClick={() => void handleFriendAction('remove')}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium border border-emerald-500/40 text-emerald-300 rounded-lg hover:bg-neutral-900 transition-colors whitespace-nowrap shrink-0"
                  >
                    <UserCheck className="w-3.5 h-3.5" />
                    <span>Friends</span>
                  </button>
                ) : friendship.recipientId === currentProfile.uid ? (
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={socialBusy}
                      onClick={() => void handleFriendAction('accept')}
                      className="px-3 py-2 text-xs font-semibold bg-white text-black rounded-lg hover:bg-neutral-200"
                    >
                      Accept
                    </button>
                    <button
                      type="button"
                      disabled={socialBusy}
                      onClick={() => void handleFriendAction('decline')}
                      className="px-3 py-2 text-xs border border-neutral-800 text-neutral-400 rounded-lg hover:text-white"
                    >
                      Decline
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    disabled={socialBusy}
                    onClick={() => void handleFriendAction('remove')}
                    className="px-3.5 py-2 text-xs border border-neutral-800 text-neutral-400 rounded-lg hover:text-white"
                  >
                    Requested
                  </button>
                )}
              </>
            )}
          </div>
        </div>

        <div className="space-y-2.5">
          <div>
            <h2 className="font-display text-xl font-semibold text-white">{profile.displayName}</h2>
            <p className="text-sm text-neutral-500">@{profile.username}</p>
          </div>

          {profile.bio && (
            <p className="text-sm text-neutral-200 leading-relaxed max-w-2xl whitespace-pre-wrap">
              {profile.bio}
            </p>
          )}

          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-neutral-400">
            {profile.location && (
              <span className="inline-flex items-center gap-1">
                <MapPin className="w-3.5 h-3.5" />
                {profile.location}
              </span>
            )}
            {safeWebsite && (
              <a
                href={safeWebsite}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-neutral-300 hover:text-white hover:underline"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                {safeWebsite.replace(/^https?:\/\//, '')}
              </a>
            )}
          </div>

          <div className="flex items-center gap-5 pt-1 text-xs tabular-nums">
            <span className="text-neutral-400">
              <strong className="text-white font-semibold">{profile.followingCount}</strong> following
            </span>
            <span className="text-neutral-400">
              <strong className="text-white font-semibold">{profile.followersCount}</strong> followers
            </span>
            <span className="text-neutral-400">
              <strong className="text-white font-semibold">{profile.postsCount}</strong> posts
            </span>
          </div>
        </div>

        {error && <p className="text-xs text-rose-400 mt-3">{error}</p>}
      </div>

      {/* Tabs */}
      <div className="flex border-b border-neutral-900">
        {(['posts', 'photos', ...(isOwn ? ['cache'] : [])] as Array<'posts' | 'photos' | 'cache'>).map(
          (t) => (
            <button
              key={t}
              type="button"
              onClick={() => setTab(t)}
              className={`flex-1 py-3.5 text-xs font-medium capitalize transition-colors border-b-2 ${
                tab === t
                  ? 'border-white text-white'
                  : 'border-transparent text-neutral-500 hover:text-neutral-300'
              }`}
            >
              {t === 'cache' ? 'Local Cache' : t}
            </button>
          ),
        )}
      </div>

      {/* Tab Body */}
      {tab === 'posts' && (
        <div>
          {posts.length === 0 ? (
            <div className="p-12 text-center text-sm text-neutral-500">No posts published yet.</div>
          ) : (
            posts.map((post) => (
              <PostCard
                key={post.id}
                post={post}
                currentProfile={currentProfile}
                onOpenProfile={onOpenProfile}
                onDeleted={(id) => setPosts((prev) => prev.filter((p) => p.id !== id))}
                onUpdated={(id, next) =>
                  setPosts((prev) => prev.map((p) => (p.id === id ? { ...p, content: next } : p)))
                }
              />
            ))
          )}
        </div>
      )}

      {tab === 'photos' && (
        <div className="p-4">
          {photoPosts.length === 0 ? (
            <div className="p-10 text-center text-sm text-neutral-500">No photos shared yet.</div>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
              {photoPosts.map((p) => (
                <div
                  key={p.id}
                  className="aspect-square rounded-lg overflow-hidden border border-neutral-900 bg-neutral-950"
                >
                  <CachedImage
                    src={p.mediaUrl}
                    alt={`Photo by ${p.authorName}`}
                    className="w-full h-full object-cover"
                  />
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {tab === 'cache' && isOwn && (
        <div className="p-6 space-y-5">
          <div className="space-y-1.5">
            <h3 className="text-sm font-semibold text-white flex items-center gap-2">
              <Database className="w-4 h-4 text-neutral-400" />
              IndexedDB Offline Cache
            </h3>
            <p className="text-xs text-neutral-400 leading-relaxed max-w-xl">
              Cached images and conversation snapshots are stored locally on this device to avoid repeated downloads and enable offline reading. Shared posts and cloud messages remain permanently stored in the cloud database.
            </p>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
            <div className="border border-neutral-900 bg-neutral-950 rounded-xl p-4 space-y-1">
              <div className="text-xs text-neutral-500">Cached images</div>
              <div className="text-lg font-semibold text-white tabular-nums">
                {cacheStats?.imageCount ?? 0}
              </div>
              <div className="text-[11px] text-neutral-500 tabular-nums">
                {formatBytes(cacheStats?.imageBytes ?? 0)}
              </div>
            </div>
            <div className="border border-neutral-900 bg-neutral-950 rounded-xl p-4 space-y-1">
              <div className="text-xs text-neutral-500">Offline chats</div>
              <div className="text-lg font-semibold text-white tabular-nums">
                {cacheStats?.conversationCount ?? 0}
              </div>
              <div className="text-[11px] text-neutral-500">Local snapshot</div>
            </div>
            <div className="border border-neutral-900 bg-neutral-950 rounded-xl p-4 space-y-1">
              <div className="text-xs text-neutral-500">Feed snapshots</div>
              <div className="text-lg font-semibold text-white tabular-nums">
                {cacheStats?.postSnapshotCount ?? 0}
              </div>
              <div className="text-[11px] text-neutral-500">Local snapshot</div>
            </div>
          </div>

          <button
            type="button"
            onClick={() => void handleClearCache()}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium border border-neutral-800 text-neutral-200 rounded-lg hover:bg-neutral-900 transition-colors"
          >
            {cacheCleared ? <Check className="w-4 h-4 text-emerald-400" /> : <Trash2 className="w-4 h-4" />}
            <span>{cacheCleared ? 'Local cache cleared' : 'Clear local cache'}</span>
          </button>
        </div>
      )}

      {/* Edit Profile Modal */}
      {editOpen && (
        <div className="fixed inset-0 z-50 bg-black/85 backdrop-blur-sm flex items-center justify-center p-4">
          <form
            onSubmit={(e) => void handleSaveProfile(e)}
            className="w-full max-w-lg border border-neutral-800 bg-neutral-950 rounded-xl overflow-hidden max-h-[90vh] flex flex-col"
          >
            <div className="px-5 py-4 border-b border-neutral-900 flex items-center justify-between">
              <h3 className="text-base font-semibold text-white">Edit profile</h3>
              <button
                type="button"
                onClick={() => setEditOpen(false)}
                className="p-1.5 text-neutral-400 hover:text-white rounded-lg"
                aria-label="Close"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4 overflow-y-auto">
              <div className="flex flex-wrap gap-3">
                <button
                  type="button"
                  onClick={() => photoInputRef.current?.click()}
                  className="inline-flex items-center gap-2 px-3.5 py-2 text-xs border border-neutral-800 rounded-lg text-neutral-200 hover:bg-neutral-900"
                >
                  <Camera className="w-3.5 h-3.5" />
                  <span>{photoFile ? `Photo: ${photoFile.name}` : 'Upload profile photo'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => coverInputRef.current?.click()}
                  className="inline-flex items-center gap-2 px-3.5 py-2 text-xs border border-neutral-800 rounded-lg text-neutral-200 hover:bg-neutral-900"
                >
                  <Camera className="w-3.5 h-3.5" />
                  <span>{coverFile ? `Cover: ${coverFile.name}` : 'Upload cover photo'}</span>
                </button>
                <input
                  ref={photoInputRef}
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  className="hidden"
                  onChange={(e) => setPhotoFile(e.target.files?.[0] || null)}
                />
                <input
                  ref={coverInputRef}
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  className="hidden"
                  onChange={(e) => setCoverFile(e.target.files?.[0] || null)}
                />
              </div>

              <label className="block space-y-1.5">
                <span className="text-xs text-neutral-400">Display name</span>
                <input
                  type="text"
                  required
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  className="w-full bg-black border border-neutral-800 rounded-lg px-3 py-2.5 text-sm text-white focus:outline-none focus:border-neutral-600"
                />
              </label>

              <label className="block space-y-1.5">
                <span className="text-xs text-neutral-400">Username</span>
                <input
                  type="text"
                  required
                  value={username}
                  onChange={(e) => setUsername(e.target.value.toLowerCase())}
                  className="w-full bg-black border border-neutral-800 rounded-lg px-3 py-2.5 text-sm text-white focus:outline-none focus:border-neutral-600"
                />
              </label>

              <label className="block space-y-1.5">
                <span className="text-xs text-neutral-400">Bio</span>
                <textarea
                  rows={3}
                  maxLength={320}
                  value={bio}
                  onChange={(e) => setBio(e.target.value)}
                  className="w-full bg-black border border-neutral-800 rounded-lg px-3 py-2.5 text-sm text-white focus:outline-none focus:border-neutral-600"
                />
              </label>

              <div className="grid sm:grid-cols-2 gap-3">
                <label className="block space-y-1.5">
                  <span className="text-xs text-neutral-400">Location</span>
                  <input
                    type="text"
                    value={location}
                    onChange={(e) => setLocation(e.target.value)}
                    placeholder="City, Country"
                    className="w-full bg-black border border-neutral-800 rounded-lg px-3 py-2.5 text-sm text-white focus:outline-none focus:border-neutral-600"
                  />
                </label>
                <label className="block space-y-1.5">
                  <span className="text-xs text-neutral-400">Website</span>
                  <input
                    type="url"
                    value={website}
                    onChange={(e) => setWebsite(e.target.value)}
                    placeholder="https://..."
                    className="w-full bg-black border border-neutral-800 rounded-lg px-3 py-2.5 text-sm text-white focus:outline-none focus:border-neutral-600"
                  />
                </label>
              </div>

              {editError && <p className="text-xs text-rose-400">{editError}</p>}
            </div>

            <div className="px-5 py-4 border-t border-neutral-900 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditOpen(false)}
                className="px-4 py-2 text-xs text-neutral-400 hover:text-white rounded-lg"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="px-5 py-2 text-xs font-semibold bg-white text-black rounded-lg hover:bg-neutral-200 disabled:opacity-50"
              >
                {saving ? 'Saving...' : 'Save changes'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
