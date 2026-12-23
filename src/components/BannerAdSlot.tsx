import React, { useEffect, useRef, useState } from 'react';
import { ExternalLink } from 'lucide-react';
import { sanitizeSafeHttpUrl, sanitizeSafeHttpsUrl } from '../lib/adminConfig.ts';
import {
  downloadChunkedImageBlob,
  recordAdClick,
  recordAdImpression,
} from '../lib/platformDb.ts';
import type { BannerAdRecord } from '../lib/types.ts';

interface BannerAdSlotProps {
  ad: BannerAdRecord;
}

export const BannerAdSlot: React.FC<BannerAdSlotProps> = ({ ad }) => {
  const [imageSrc, setImageSrc] = useState<string>(sanitizeSafeHttpsUrl(ad.imageUrl));
  const trackedRef = useRef<string | null>(null);

  useEffect(() => {
    const safeUrl = sanitizeSafeHttpsUrl(ad.imageUrl);
    if (safeUrl) {
      setImageSrc(safeUrl);
      return;
    }
    if (!ad.hasImage) {
      setImageSrc('');
      return;
    }

    let cancelled = false;
    let objUrl = '';
    void downloadChunkedImageBlob(`bannerAdMedia/${ad.id}`).then((blob) => {
      if (cancelled || !blob) return;
      objUrl = URL.createObjectURL(blob);
      setImageSrc(objUrl);
    });

    return () => {
      cancelled = true;
      if (objUrl) URL.revokeObjectURL(objUrl);
    };
  }, [ad.id, ad.hasImage, ad.imageUrl]);

  useEffect(() => {
    if (trackedRef.current === ad.id) return;
    trackedRef.current = ad.id;
    void recordAdImpression(ad.id);
  }, [ad.id]);

  const safeLink = sanitizeSafeHttpUrl(ad.linkUrl);

  const inner = (
    <div className="border-b border-neutral-900 bg-neutral-950/70 px-4 py-4 sm:px-5 space-y-2.5">
      <div className="flex items-center justify-between gap-2 text-[10px] uppercase tracking-widest text-neutral-500">
        <span>Sponsored</span>
        {safeLink && <ExternalLink className="w-3 h-3 text-neutral-500" />}
      </div>

      {imageSrc && (
        <div className="rounded-xl overflow-hidden border border-neutral-800 bg-black">
          <img
            src={imageSrc}
            alt={ad.title}
            className="w-full max-h-56 object-cover"
          />
        </div>
      )}

      <div className="space-y-1">
        <div className="text-sm font-semibold text-white">{ad.title}</div>
        {ad.description && (
          <p className="text-xs text-neutral-400 leading-relaxed break-words">
            {ad.description}
          </p>
        )}
      </div>
    </div>
  );

  if (safeLink) {
    return (
      <a
        href={safeLink}
        target="_blank"
        rel="noopener noreferrer"
        onClick={() => void recordAdClick(ad.id)}
        className="block hover:bg-neutral-950 transition-colors"
      >
        {inner}
      </a>
    );
  }

  return inner;
};
