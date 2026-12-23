import type {
  BannerAdRecord,
  MembershipRecord,
  PlatformBadgeRecord,
  PlatformConfigRecord,
  PremiumPlanId,
  ProfileThemeId,
} from './types.ts';

/**
 * Exactly ONE account can ever hold Super Admin privileges.
 * Enforced both on the Express server (Firebase ID token verification)
 * and inside Firebase Realtime Database Security Rules.
 */
export const SUPER_ADMIN_EMAIL = 'asajim343@gmail.com';

export function isSuperAdminEmail(email: string | null | undefined, emailVerified: boolean): boolean {
  if (!email || !emailVerified) return false;
  return email.trim().toLowerCase() === SUPER_ADMIN_EMAIL;
}

export const PLAN_META: Record<
  PremiumPlanId,
  { id: PremiumPlanId; name: string; durationLabel: string; durationDays: number }
> = {
  monthly: {
    id: 'monthly',
    name: 'Monthly',
    durationLabel: '30 days',
    durationDays: 30,
  },
  six_months: {
    id: 'six_months',
    name: '6 Months',
    durationLabel: '180 days',
    durationDays: 180,
  },
  yearly: {
    id: 'yearly',
    name: 'Yearly',
    durationLabel: '365 days',
    durationDays: 365,
  },
};

export const DEFAULT_PLATFORM_CONFIG: PlatformConfigRecord = {
  pricing: {
    monthly: 5,
    sixMonths: 25,
    yearly: 45,
  },
  benefits: [
    'Premium profile badge next to your name',
    'Exclusive monochrome & accent profile themes',
    'Special Premium membership label on your profile',
    'Custom profile header accent customization',
    'Priority support review from the platform team',
    'Early access to upcoming SPIDERMAN features',
  ],
  paymentMethodsText:
    'Pay using an approved payment method arranged by the platform (for example: Bank Transfer, Mobile Banking, or PayPal), then submit your transaction ID / payment reference below. Never enter card numbers, CVVs, or passwords.',
  verificationSettings: {
    enabled: true,
    feeUsd: 5,
    requirements:
      'Active account with a verified email address, completed profile photo and username, and a valid payment reference submitted for Super Admin review.',
    policyText:
      'This is a platform membership / paid verification badge reviewed by the Super Admin. It does NOT automatically represent government-issued identity verification. The badge may be removed if your membership expires, payment cannot be verified, or platform rules are violated.',
  },
  announcement: {
    enabled: false,
    title: '',
    body: '',
    updatedAt: 0,
  },
  updatedAt: 0,
};

export function getPlanPrice(
  config: PlatformConfigRecord | null | undefined,
  plan: PremiumPlanId,
): number {
  const pricing = config?.pricing ?? DEFAULT_PLATFORM_CONFIG.pricing;
  switch (plan) {
    case 'monthly':
      return pricing.monthly;
    case 'six_months':
      return pricing.sixMonths;
    case 'yearly':
      return pricing.yearly;
  }
}

export const PROFILE_THEMES: Array<{
  id: ProfileThemeId;
  label: string;
  premiumOnly: boolean;
  borderClass: string;
  headerAccentClass: string;
  ringClass: string;
}> = [
  {
    id: 'obsidian',
    label: 'Obsidian (Default)',
    premiumOnly: false,
    borderClass: 'border-neutral-800',
    headerAccentClass: 'from-neutral-900 to-black',
    ringClass: 'ring-neutral-800',
  },
  {
    id: 'midnight',
    label: 'Midnight Blue',
    premiumOnly: true,
    borderClass: 'border-sky-500/40',
    headerAccentClass: 'from-sky-950/80 to-black',
    ringClass: 'ring-sky-500/40',
  },
  {
    id: 'crimson',
    label: 'Spider Crimson',
    premiumOnly: true,
    borderClass: 'border-rose-500/40',
    headerAccentClass: 'from-rose-950/80 to-black',
    ringClass: 'ring-rose-500/40',
  },
  {
    id: 'graphite',
    label: 'Silver Graphite',
    premiumOnly: true,
    borderClass: 'border-neutral-400/50',
    headerAccentClass: 'from-neutral-700/60 to-black',
    ringClass: 'ring-neutral-400/50',
  },
  {
    id: 'gold',
    label: 'Obsidian Gold',
    premiumOnly: true,
    borderClass: 'border-amber-400/45',
    headerAccentClass: 'from-amber-950/70 to-black',
    ringClass: 'ring-amber-400/45',
  },
];

export function getProfileThemeMeta(themeId: ProfileThemeId | null | undefined) {
  return PROFILE_THEMES.find((t) => t.id === themeId) ?? PROFILE_THEMES[0];
}

export function isBadgePremiumActive(badge: PlatformBadgeRecord | null | undefined): boolean {
  if (!badge?.premium) return false;
  if (badge.premiumExpiresAt && badge.premiumExpiresAt > 0 && badge.premiumExpiresAt < Date.now()) {
    return false;
  }
  return true;
}

export function isMembershipActive(membership: MembershipRecord | null | undefined): boolean {
  if (!membership || membership.status !== 'active') return false;
  return membership.expiresAt > Date.now();
}

export function isAdCurrentlyActive(ad: BannerAdRecord, now = Date.now()): boolean {
  if (!ad.active) return false;
  if (ad.startDate && ad.startDate > now) return false;
  if (ad.endDate && ad.endDate > 0 && ad.endDate < now) return false;
  return true;
}

export function sanitizeSafeHttpUrl(raw: string | null | undefined): string {
  if (!raw || typeof raw !== 'string') return '';
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return '';
    return parsed.toString();
  } catch {
    return '';
  }
}

export function sanitizeSafeHttpsUrl(raw: string | null | undefined): string {
  if (!raw || typeof raw !== 'string') return '';
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol !== 'https:') return '';
    return parsed.toString();
  } catch {
    return '';
  }
}
