import React, { useEffect, useMemo, useState } from 'react';
import { X } from 'lucide-react';
import { Avatar } from './Avatar.tsx';
import { useLiveUser } from '../contexts/UserDirectoryContext.tsx';
import { REACTION_BY_TYPE, summarizeReactions } from '../lib/reactions.ts';
import type { ReactionType, RealtimeReactionRecord } from '../lib/types.ts';

const ReactionRow: React.FC<{
  reaction: RealtimeReactionRecord;
  onSelect: (uid: string) => void;
}> = ({ reaction: r, onSelect }) => {
  const { user } = useLiveUser(r.uid);
  const meta = REACTION_BY_TYPE[r.type];
  const displayName = user?.displayName || r.displayName;
  const username = user?.username || r.username;
  return (
    <button
      type="button"
      onClick={() => onSelect(r.uid)}
      className="w-full px-2.5 py-2.5 rounded-xl flex items-center gap-3 text-left hover:bg-neutral-900 transition-colors"
    >
      <div className="relative shrink-0">
        <Avatar userId={r.uid} remoteUrl={r.photoURL || null} name={displayName} size="sm" />
        <span
          aria-label={meta.label}
          className="absolute -bottom-1 -right-1 w-5 h-5 rounded-full bg-black border border-neutral-800 flex items-center justify-center text-[11px] leading-none"
        >
          {meta.emoji}
        </span>
      </div>
      <div className="min-w-0 flex-1">
        <div className="text-sm font-medium text-white truncate">{displayName}</div>
        <div className="text-xs text-neutral-500 truncate">@{username}</div>
      </div>
      <span className={`text-xs font-medium shrink-0 ${meta.textClass}`}>{meta.label}</span>
    </button>
  );
};

interface ReactionsModalProps {
  open: boolean;
  reactions: RealtimeReactionRecord[];
  onClose: () => void;
  onOpenProfile?: (uid: string) => void;
}

export const ReactionsModal: React.FC<ReactionsModalProps> = ({
  open,
  reactions,
  onClose,
  onOpenProfile,
}) => {
  const [filter, setFilter] = useState<'all' | ReactionType>('all');

  useEffect(() => {
    if (!open) return undefined;
    setFilter('all');
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  const { total, breakdown } = useMemo(() => summarizeReactions(reactions), [reactions]);

  const filteredList = useMemo(() => {
    const base = filter === 'all' ? reactions : reactions.filter((r) => r.type === filter);
    return [...base].sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  }, [reactions, filter]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[75] flex items-end sm:items-center justify-center bg-black/80 backdrop-blur-xs p-0 sm:p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Post reactions"
    >
      <div
        className="w-full sm:max-w-md max-h-[82dvh] bg-neutral-950 border border-neutral-800 rounded-t-2xl sm:rounded-2xl flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-4 py-3 border-b border-neutral-900 flex items-center justify-between gap-2 shrink-0">
          <h2 className="text-sm font-semibold text-white">Reactions</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="p-1.5 rounded-lg text-neutral-500 hover:text-white hover:bg-neutral-900"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Reaction filter tabs */}
        <div className="px-3 py-2 border-b border-neutral-900 flex items-center gap-1.5 overflow-x-auto shrink-0">
          <button
            type="button"
            onClick={() => setFilter('all')}
            className={`min-h-[34px] px-3 rounded-full text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
              filter === 'all'
                ? 'bg-white text-black'
                : 'bg-neutral-900 text-neutral-300 hover:bg-neutral-800'
            }`}
          >
            All <span className="tabular-nums ml-0.5">{total}</span>
          </button>

          {breakdown.map(({ meta, count }) => (
            <button
              key={meta.type}
              type="button"
              onClick={() => setFilter(meta.type)}
              className={`min-h-[34px] px-2.5 rounded-full text-xs font-medium inline-flex items-center gap-1 whitespace-nowrap shrink-0 transition-colors ${
                filter === meta.type
                  ? 'bg-white text-black'
                  : 'bg-neutral-900 text-neutral-300 hover:bg-neutral-800'
              }`}
            >
              <span className="text-sm leading-none">{meta.emoji}</span>
              <span className="tabular-nums">{count}</span>
            </button>
          ))}
        </div>

        {/* Users who reacted */}
        <div className="flex-1 overflow-y-auto p-3 space-y-1.5 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
          {filteredList.length === 0 ? (
            <p className="py-10 text-center text-xs text-neutral-500">No reactions yet.</p>
          ) : (
            filteredList.map((r) => (
              <ReactionRow
                key={r.uid}
                reaction={r}
                onSelect={(uid) => {
                  if (onOpenProfile) {
                    onOpenProfile(uid);
                    onClose();
                  }
                }}
              />
            ))
          )}
        </div>
      </div>
    </div>
  );
};
