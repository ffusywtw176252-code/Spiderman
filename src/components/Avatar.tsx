import React, { useEffect, useState } from 'react';
import { getMediaObjectUrl } from '../lib/localDb.ts';

interface AvatarProps {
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
  mediaId,
  remoteUrl,
  previewSrc,
  name,
  size = 'md',
  className = '',
}) => {
  const [src, setSrc] = useState<string | null>(previewSrc || remoteUrl || null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let active = true;
    setFailed(false);

    if (previewSrc) {
      setSrc(previewSrc);
      return () => {
        active = false;
      };
    }

    if (!mediaId) {
      setSrc(remoteUrl || null);
      return () => {
        active = false;
      };
    }

    void getMediaObjectUrl(mediaId)
      .then((url) => {
        if (active) setSrc(url || remoteUrl || null);
      })
      .catch(() => {
        if (active) setSrc(remoteUrl || null);
      });

    return () => {
      active = false;
    };
  }, [mediaId, remoteUrl, previewSrc]);

  const initials = (name || '?')
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() || '')
    .join('');

  return (
    <div
      className={`relative rounded-full bg-neutral-900 border border-neutral-800 flex items-center justify-center overflow-hidden shrink-0 ${SIZE_CLASSES[size]} ${className}`}
    >
      {src && !failed ? (
        <img
          src={src}
          alt={name}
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
