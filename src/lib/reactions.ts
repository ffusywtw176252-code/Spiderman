import type { ReactionType, RealtimeReactionRecord } from './types.ts';

export interface ReactionMeta {
  type: ReactionType;
  emoji: string;
  label: string;
  textClass: string;
  bgClass: string;
}

export const REACTIONS: ReactionMeta[] = [
  {
    type: 'like',
    emoji: '👍',
    label: 'Like',
    textClass: 'text-sky-400',
    bgClass: 'bg-sky-500/15',
  },
  {
    type: 'love',
    emoji: '❤️',
    label: 'Love',
    textClass: 'text-rose-400',
    bgClass: 'bg-rose-500/15',
  },
  {
    type: 'care',
    emoji: '🥰',
    label: 'Care',
    textClass: 'text-amber-300',
    bgClass: 'bg-amber-500/15',
  },
  {
    type: 'haha',
    emoji: '😆',
    label: 'Haha',
    textClass: 'text-amber-300',
    bgClass: 'bg-amber-500/15',
  },
  {
    type: 'wow',
    emoji: '😮',
    label: 'Wow',
    textClass: 'text-amber-300',
    bgClass: 'bg-amber-500/15',
  },
  {
    type: 'sad',
    emoji: '😢',
    label: 'Sad',
    textClass: 'text-amber-300',
    bgClass: 'bg-amber-500/15',
  },
  {
    type: 'angry',
    emoji: '😡',
    label: 'Angry',
    textClass: 'text-orange-400',
    bgClass: 'bg-orange-500/15',
  },
];

export const REACTION_BY_TYPE: Record<ReactionType, ReactionMeta> = REACTIONS.reduce(
  (acc, item) => {
    acc[item.type] = item;
    return acc;
  },
  {} as Record<ReactionType, ReactionMeta>,
);

export interface ReactionSummaryItem {
  meta: ReactionMeta;
  count: number;
}

export function summarizeReactions(records: RealtimeReactionRecord[]): {
  total: number;
  breakdown: ReactionSummaryItem[];
  top: ReactionSummaryItem[];
} {
  const counts = new Map<ReactionType, number>();
  for (const r of records) {
    if (!r || !REACTION_BY_TYPE[r.type]) continue;
    counts.set(r.type, (counts.get(r.type) || 0) + 1);
  }
  const breakdown: ReactionSummaryItem[] = REACTIONS.filter((m) => (counts.get(m.type) || 0) > 0)
    .map((meta) => ({
      meta,
      count: counts.get(meta.type) || 0,
    }))
    .sort((a, b) => b.count - a.count);

  return {
    total: records.filter((r) => Boolean(r && REACTION_BY_TYPE[r.type])).length,
    breakdown,
    top: breakdown.slice(0, 3),
  };
}

export function buildPostShareUrl(postId: string): string {
  if (typeof window === 'undefined') {
    return `/?post=${encodeURIComponent(postId)}`;
  }
  const base = `${window.location.origin}${window.location.pathname}`;
  return `${base}?post=${encodeURIComponent(postId)}`;
}

export function buildPostShareText(params: {
  authorName: string;
  title?: string;
  description?: string;
  content?: string;
}): string {
  const snippet = (params.title || params.description || params.content || '').trim().slice(0, 140);
  if (snippet) {
    return `${params.authorName} on SPIDERMAN: "${snippet}"`;
  }
  return `Check out this post by ${params.authorName} on SPIDERMAN`;
}

export async function copyTextSafely(text: string): Promise<boolean> {
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fallback below
  }
  try {
    const el = document.createElement('textarea');
    el.value = text;
    el.setAttribute('readonly', 'true');
    el.style.position = 'fixed';
    el.style.opacity = '0';
    el.style.left = '-9999px';
    document.body.appendChild(el);
    el.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(el);
    return ok;
  } catch {
    return false;
  }
}
