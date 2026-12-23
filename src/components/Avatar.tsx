import React, { useEffect, useState } from 'react';
import { useLiveUser } from '../contexts/UserDirectoryContext.tsx';
import { getMediaObjectUrl } from '../lib/localDb.ts';

interface AvatarProps {
  userId?: string | null;
  mediaId?: string | null;
  remoteUrl?: string | null;
  previewSrc?: string | null;
  name: string;
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl';
  className?: string;
}

const SIZE_CLASSES: Record<NonNullable<AvatarProps['size']>, string> = {
  xs: 'w-7 h-7 text-[10px]',
  sm: 'w-9 h-9 text-xs',
  md: 'w-11 h-11 text-sm',
  lg: 'w-14 h-14 text-base',
  xl: 'w-20 h-20 text-xl',
};

export const Avatar: React.FC<AvatarProps> = ({
  userId,
  mediaId,
  remoteUrl,
  previewSrc,
  name,
  size = 'md',
  className = '',
}) => {
  const { user: liveUser, avatarUrl: liveAvatarUrl, isLoaded: isLiveLoaded } = useLiveUser(userId);
  const [localSrc, setLocalSrc] = useState<string | null>(previewSrc || remoteUrl || null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let active = true;
    setFailed(false);

    if (previewSrc) {
      setLocalSrc(previewSrc);
      return () => {
        active = false;
      };
    }

    if (!mediaId) {
      setLocalSrc(remoteUrl || null);
      return () => {
        active = false;
      };
    }

    void getMediaObjectUrl(mediaId)
      .then((url) => {
        if (active) setLocalSrc(url || remoteUrl || null);
      })
      .catch(() => {
        if (active) setLocalSrc(remoteUrl || null);
      });

    return () => {
      active = false;
    };
  }, [mediaId, remoteUrl, previewSrc]);

  // If RTDB user is loaded, always trust the live user record (never leak stale remoteUrl snapshots)
  const effectiveName = (liveUser?.displayName || name || '?').trim();
  let resolvedSrc: string | null = null;
  if (previewSrc) {
    resolvedSrc = previewSrc;
  } else if (userId && isLiveLoaded) {
    if (liveUser?.hasAvatar === true) {
      resolvedSrc = liveAvatarUrl || (mediaId ? localSrc : null);
    } else if (liveUser?.photoURL) {
      resolvedSrc = liveUser.photoURL;
    } else {
      resolvedSrc = null;
    }
  } else if (liveAvatarUrl) {
    resolvedSrc = liveAvatarUrl;
  } else {
    resolvedSrc = localSrc;
  }

  useEffect(() => {
    setFailed(false);
  }, [resolvedSrc]);

  const initials = effectiveName
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() || '')
    .join('');

  return (
    <div
      className={`relative rounded-full bg-neutral-900 border border-neutral-800 flex items-center justify-center overflow-hidden shrink-0 ${SIZE_CLASSES[size]} ${className}`}
    >
      {resolvedSrc && !failed ? (
        <img
          src={resolvedSrc}
          alt={effectiveName}
          decoding="async"
          referrerPolicy="no-referrer"
          onError={() => setFailed(true)}
          className="w-full h-full object-cover rounded-full"
        />
      ) : (
        <span className="font-semibold text-neutral-300 select-none">{initials || '?'}</span>
      )}
    </div>
  );
};
