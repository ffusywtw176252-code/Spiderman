import React, { useEffect, useState } from 'react';
import { Loader2, Users } from 'lucide-react';
import { downloadGroupPhotoBlob } from '../lib/groupsDb.ts';

interface GroupAvatarProps {
  groupId: string;
  name: string;
  hasPhoto?: boolean;
  photoMimeType?: string | null;
  photoChunks?: number | null;
  versionKey?: number;
  size?: 'xs' | 'sm' | 'md' | 'lg';
  className?: string;
}

const SIZE_CLASSES: Record<NonNullable<GroupAvatarProps['size']>, string> = {
  xs: 'w-7 h-7',
  sm: 'w-9 h-9',
  md: 'w-11 h-11',
  lg: 'w-16 h-16',
};

const ICON_CLASSES: Record<NonNullable<GroupAvatarProps['size']>, string> = {
  xs: 'w-3.5 h-3.5',
  sm: 'w-4 h-4',
  md: 'w-5 h-5',
  lg: 'w-7 h-7',
};

const cachedUrls = new Map<string, string>();

export const GroupAvatar: React.FC<GroupAvatarProps> = ({
  groupId,
  name,
  hasPhoto,
  photoMimeType,
  photoChunks,
  versionKey = 0,
  size = 'md',
  className = '',
}) => {
  const cacheKey = `${groupId}:${versionKey}:${photoChunks || 0}`;
  const [url, setUrl] = useState<string | null>(() => cachedUrls.get(cacheKey) || null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    let active = true;
    if (!hasPhoto) {
      setUrl(null);
      return undefined;
    }
    const hit = cachedUrls.get(cacheKey);
    if (hit) {
      setUrl(hit);
      return undefined;
    }
    setLoading(true);
    void downloadGroupPhotoBlob({
      id: groupId,
      hasPhoto,
      photoMimeType,
      photoChunks,
    })
      .then((blob) => {
        if (!active || !blob) return;
        const objectUrl = URL.createObjectURL(blob);
        cachedUrls.set(cacheKey, objectUrl);
        setUrl(objectUrl);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [groupId, hasPhoto, photoMimeType, photoChunks, cacheKey]);

  return (
    <div
      className={`${SIZE_CLASSES[size]} rounded-full bg-neutral-900 border border-neutral-800 flex items-center justify-center overflow-hidden shrink-0 ${className}`}
      aria-label={name}
    >
      {url ? (
        <img src={url} alt={name} className="w-full h-full object-cover" />
      ) : loading ? (
        <Loader2 className={`${ICON_CLASSES[size]} text-neutral-600 animate-spin`} />
      ) : (
        <Users className={`${ICON_CLASSES[size]} text-neutral-400`} />
      )}
    </div>
  );
};
