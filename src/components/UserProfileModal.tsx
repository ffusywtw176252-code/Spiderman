import React, { useEffect, useState } from 'react';
import { Check, Loader2, MapPin, MessageCircle, Trash2, X } from 'lucide-react';
import defaultCoverImg from '../assets/images/spiderman_default_cover_1797947432025.jpg';
import { Avatar } from './Avatar.tsx';
import { CachedImage } from './CachedImage.tsx';
import { PostCard } from './PostCard.tsx';
import {
  getProfile,
  listFriendEntries,
  listPosts,
  removeFriendship,
  updateFriendshipStatus,
} from '../lib/localDb.ts';
import type { LocalFriendship, LocalPost, LocalProfile } from '../lib/types.ts';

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
  const isSelf = targetId === currentProfile.id;
  const [profile, setProfile] = useState<LocalProfile | null>(isSelf ? currentProfile : null);
  const [posts, setPosts] = useState<LocalPost[]>([]);
  const [friendship, setFriendship] = useState<LocalFriendship | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let active = true;
    setLoading(true);
    void Promise.all([
      isSelf ? Promise.resolve(currentProfile) : getProfile(targetId),
      listPosts(targetId),
      !isSelf ? listFriendEntries() : Promise.resolve([]),
    ])
      .then(([prof, userPosts, entries]) => {
        if (!active) return;
        setProfile(prof);
        setPosts(userPosts);
        const match = entries.find((e) => e.profile.id === targetId);
        setFriendship(match?.friendship || null);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [targetId, currentProfile, isSelf]);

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

  return (
    <div
      className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        className="w-full h-full sm:h-auto sm:max-h-[90vh] sm:max-w-xl bg-black border-0 sm:border border-neutral-800 sm:rounded-2xl overflow-y-auto flex flex-col"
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
            This local profile is no longer available.
          </div>
        ) : (
          <div className="flex-1">
            <div className="h-36 bg-neutral-950 border-b border-neutral-900 overflow-hidden">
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
                  remoteUrl={isSelf ? currentProfile.avatarRemoteUrl : null}
                  name={profile.displayName}
                  size="xl"
                  className="border-4 border-black"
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

              <div>
                <h3 className="text-lg font-semibold text-white">{profile.displayName}</h3>
                <p className="text-xs text-neutral-500">@{profile.username}</p>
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
                No posts yet.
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
    </div>
  );
};
