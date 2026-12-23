import React from 'react';
import { BadgeCheck, Crown, ShieldCheck } from 'lucide-react';
import { isBadgePremiumActive } from '../lib/adminConfig.ts';
import type { PlatformBadgeRecord } from '../lib/types.ts';

interface UserBadgesProps {
  badge: PlatformBadgeRecord | null | undefined;
  showLabels?: boolean;
  compact?: boolean;
}

export const UserBadges: React.FC<UserBadgesProps> = ({
  badge,
  showLabels = false,
  compact = false,
}) => {
  if (!badge) return null;
  const isSuper = Boolean(badge.isSuperAdmin);
  const isVerified = Boolean(badge.verified);
  const isPremium = isBadgePremiumActive(badge);

  if (!isSuper && !isVerified && !isPremium) return null;

  return (
    <span className="inline-flex items-center gap-1 shrink-0 align-middle">
      {isVerified && (
        <span
          title="Verified platform membership badge (not government ID verification)"
          aria-label="Verified badge"
          className="inline-flex items-center shrink-0"
        >
          <BadgeCheck className={`${compact ? 'w-3.5 h-3.5' : 'w-4 h-4'} text-sky-400 fill-sky-500/20`} />
        </span>
      )}
      {isSuper && (
        <span
          title="Official Super Admin"
          className={`inline-flex items-center gap-1 rounded border border-white/40 bg-white text-black font-bold tracking-wider uppercase whitespace-nowrap shrink-0 ${
            compact ? 'px-1 py-0.5 text-[8px] leading-none' : 'px-1.5 py-0.5 text-[9px] leading-none'
          }`}
        >
          <ShieldCheck className="w-2.5 h-2.5" />
          SUPER ADMIN
        </span>
      )}
      {!isSuper && isPremium && showLabels && (
        <span
          title="Active Premium Member"
          className={`inline-flex items-center gap-1 rounded border border-amber-400/40 bg-amber-950/40 text-amber-300 font-semibold tracking-wider uppercase whitespace-nowrap shrink-0 ${
            compact ? 'px-1 py-0.5 text-[8px] leading-none' : 'px-1.5 py-0.5 text-[9px] leading-none'
          }`}
        >
          <Crown className="w-2.5 h-2.5" />
          PREMIUM
        </span>
      )}
      {!isSuper && isPremium && !showLabels && (
        <span title="Premium Member" className="inline-flex items-center shrink-0">
          <Crown className={`${compact ? 'w-3 h-3' : 'w-3.5 h-3.5'} text-amber-400`} />
        </span>
      )}
    </span>
  );
};
