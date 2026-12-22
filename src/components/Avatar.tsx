import React, { useState } from 'react';
import { sanitizeSafeUrl } from '../lib/validation.ts';
import { cn } from '../lib/utils.ts';

interface AvatarProps {
  src?: string;
  name: string;
  size?: 'sm' | 'md' | 'lg' | 'xl';
  showPresence?: boolean;
  isOnline?: boolean;
  className?: string;
}

const SIZE_MAP = {
  sm: 'w-8 h-8 text-xs',
  md: 'w-10 h-10 text-sm',
  lg: 'w-12 h-12 text-base',
  xl: 'w-24 h-24 text-2xl',
};

export const Avatar: React.FC<AvatarProps> = ({
  src,
  name,
  size = 'md',
  showPresence = false,
  isOnline = false,
  className,
}) => {
  const [failed, setFailed] = useState(false);
  const safeUrl = src ? sanitizeSafeUrl(src) : '';
  const initials = (name || 'S')
    .split(/\s+/)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() || '')
    .join('');

  return (
    <div className={cn('relative shrink-0', SIZE_MAP[size], className)}>
      {safeUrl && !failed ? (
        <img
          src={safeUrl}
          alt={name}
          referrerPolicy="no-referrer"
          loading="lazy"
          onError={() => setFailed(true)}
          className="w-full h-full rounded-full object-cover bg-neutral-900 border border-neutral-800"
        />
      ) : (
        <div
          aria-label={name}
          className="w-full h-full rounded-full bg-neutral-900 border border-neutral-800 text-neutral-200 font-semibold flex items-center justify-center select-none"
        >
          {initials}
        </div>
      )}
      {showPresence && (
        <span
          aria-label={isOnline ? 'Online' : 'Offline'}
          className={cn(
            'absolute bottom-0 right-0 block w-2.5 h-2.5 rounded-full ring-2 ring-black',
            isOnline ? 'bg-emerald-500' : 'bg-neutral-600',
          )}
        />
      )}
    </div>
  );
};
