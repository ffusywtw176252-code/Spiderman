import React, { useEffect, useState } from 'react';
import { ImageOff } from 'lucide-react';
import { getMediaObjectUrl } from '../lib/localDb.ts';

interface CachedImageProps {
  mediaId?: string | null;
  fallbackSrc?: string;
  alt: string;
  className?: string;
  loading?: 'lazy' | 'eager';
}

export const CachedImage: React.FC<CachedImageProps> = ({
  mediaId,
  fallbackSrc,
  alt,
  className = '',
  loading = 'lazy',
}) => {
  const [resolvedSrc, setResolvedSrc] = useState<string | null>(fallbackSrc || null);
  const [unavailable, setUnavailable] = useState(false);

  useEffect(() => {
    let active = true;
    setUnavailable(false);

    if (!mediaId) {
      setResolvedSrc(fallbackSrc || null);
      if (!fallbackSrc) setUnavailable(true);
      return () => {
        active = false;
      };
    }

    void getMediaObjectUrl(mediaId)
      .then((url) => {
        if (!active) return;
        if (url) {
          setResolvedSrc(url);
          setUnavailable(false);
        } else if (fallbackSrc) {
          setResolvedSrc(fallbackSrc);
        } else {
          setResolvedSrc(null);
          setUnavailable(true);
        }
      })
      .catch(() => {
        if (!active) return;
        if (fallbackSrc) {
          setResolvedSrc(fallbackSrc);
        } else {
          setResolvedSrc(null);
          setUnavailable(true);
        }
      });

    return () => {
      active = false;
    };
  }, [mediaId, fallbackSrc]);

  if (unavailable || !resolvedSrc) {
    return (
      <div
        className={`flex flex-col items-center justify-center gap-1.5 bg-neutral-950 border border-neutral-900 text-neutral-500 text-xs p-4 text-center ${className}`}
      >
        <ImageOff className="w-5 h-5 text-neutral-600" />
        <span>Photo unavailable</span>
      </div>
    );
  }

  return (
    <img
      src={resolvedSrc}
      alt={alt}
      loading={loading}
      onError={() => setUnavailable(true)}
      className={className}
    />
  );
};
