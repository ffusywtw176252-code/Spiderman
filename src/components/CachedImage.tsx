import React, { useEffect, useState } from 'react';
import { ImageOff } from 'lucide-react';
import { fetchAndCacheImage } from '../lib/indexedCache.ts';
import { sanitizeSafeUrl } from '../lib/validation.ts';
import { cn } from '../lib/utils.ts';

interface CachedImageProps {
  src: string;
  alt: string;
  className?: string;
  fallbackClassName?: string;
  enableCache?: boolean;
  onClick?: () => void;
}

export const CachedImage: React.FC<CachedImageProps> = ({
  src,
  alt,
  className,
  fallbackClassName,
  enableCache = true,
  onClick,
}) => {
  const safeSrc = src.startsWith('/src/') || src.startsWith('blob:') ? src : sanitizeSafeUrl(src);
  const [resolvedSrc, setResolvedSrc] = useState<string>(safeSrc);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
    if (!safeSrc) {
      setResolvedSrc('');
      return;
    }

    setResolvedSrc(safeSrc);

    if (!enableCache || !safeSrc.startsWith('http')) {
      return;
    }

    let cancelled = false;
    let createdBlobUrl: string | null = null;

    void fetchAndCacheImage(safeSrc).then((url) => {
      if (cancelled) {
        if (url.startsWith('blob:')) URL.revokeObjectURL(url);
        return;
      }
      if (url.startsWith('blob:')) {
        createdBlobUrl = url;
      }
      setResolvedSrc(url);
    });

    return () => {
      cancelled = true;
      if (createdBlobUrl) {
        URL.revokeObjectURL(createdBlobUrl);
      }
    };
  }, [safeSrc, enableCache]);

  if (!safeSrc || failed) {
    return (
      <div
        className={cn(
          'flex items-center justify-center bg-neutral-950 border border-neutral-900 text-neutral-600',
          fallbackClassName || className,
        )}
        role="img"
        aria-label={alt}
      >
        <ImageOff className="w-5 h-5" />
      </div>
    );
  }

  return (
    <img
      src={resolvedSrc}
      alt={alt}
      loading="lazy"
      decoding="async"
      referrerPolicy="no-referrer"
      onClick={onClick}
      onError={() => {
        if (resolvedSrc !== safeSrc && safeSrc) {
          setResolvedSrc(safeSrc);
        } else {
          setFailed(true);
        }
      }}
      className={className}
    />
  );
};
