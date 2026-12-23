import React, { useEffect, useRef, useState } from 'react';
import { ChevronUp, ThumbsUp } from 'lucide-react';
import { REACTIONS, REACTION_BY_TYPE } from '../lib/reactions.ts';
import type { ReactionType } from '../lib/types.ts';

interface ReactionButtonProps {
  selectedReaction: ReactionType | null;
  totalCount: number;
  disabled?: boolean;
  onSelectReaction: (type: ReactionType) => void;
  onQuickToggle: () => void;
}

export const ReactionButton: React.FC<ReactionButtonProps> = ({
  selectedReaction,
  disabled = false,
  onSelectReaction,
  onQuickToggle,
}) => {
  const [open, setOpen] = useState(false);
  const [hoveredType, setHoveredType] = useState<ReactionType | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const hoverOpenTimerRef = useRef<number | null>(null);
  const hoverCloseTimerRef = useRef<number | null>(null);
  const longPressTimerRef = useRef<number | null>(null);
  const longPressFiredRef = useRef(false);

  const clearTimers = () => {
    if (hoverOpenTimerRef.current !== null) {
      window.clearTimeout(hoverOpenTimerRef.current);
      hoverOpenTimerRef.current = null;
    }
    if (hoverCloseTimerRef.current !== null) {
      window.clearTimeout(hoverCloseTimerRef.current);
      hoverCloseTimerRef.current = null;
    }
    if (longPressTimerRef.current !== null) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
  };

  useEffect(() => {
    return () => clearTimers();
  }, []);

  // Close tray when clicking/tapping outside or pressing Escape
  useEffect(() => {
    if (!open) return undefined;
    const handleOutside = (e: MouseEvent | TouchEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
        setHoveredType(null);
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
        setHoveredType(null);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('touchstart', handleOutside, { passive: true });
    window.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('touchstart', handleOutside);
      window.removeEventListener('keydown', handleKey);
    };
  }, [open]);

  const handleMouseEnter = () => {
    if (disabled) return;
    if (hoverCloseTimerRef.current !== null) {
      window.clearTimeout(hoverCloseTimerRef.current);
      hoverCloseTimerRef.current = null;
    }
    if (!open) {
      hoverOpenTimerRef.current = window.setTimeout(() => {
        setOpen(true);
      }, 180);
    }
  };

  const handleMouseLeave = () => {
    if (hoverOpenTimerRef.current !== null) {
      window.clearTimeout(hoverOpenTimerRef.current);
      hoverOpenTimerRef.current = null;
    }
    hoverCloseTimerRef.current = window.setTimeout(() => {
      setOpen(false);
      setHoveredType(null);
    }, 260);
  };

  const handleTouchStart = () => {
    if (disabled) return;
    longPressFiredRef.current = false;
    if (longPressTimerRef.current !== null) {
      window.clearTimeout(longPressTimerRef.current);
    }
    longPressTimerRef.current = window.setTimeout(() => {
      longPressFiredRef.current = true;
      setOpen(true);
      if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
        try {
          navigator.vibrate(15);
        } catch {
          // ignore
        }
      }
    }, 350);
  };

  const handleTouchMove = () => {
    if (longPressTimerRef.current !== null) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
  };

  const handleTouchEnd = () => {
    if (longPressTimerRef.current !== null) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
  };

  const handleMainClick = () => {
    if (disabled) return;
    if (longPressFiredRef.current) {
      longPressFiredRef.current = false;
      return;
    }
    if (open) {
      setOpen(false);
      setHoveredType(null);
      return;
    }
    onQuickToggle();
  };

  const handlePick = (type: ReactionType) => {
    setOpen(false);
    setHoveredType(null);
    onSelectReaction(type);
  };

  const activeMeta = selectedReaction ? REACTION_BY_TYPE[selectedReaction] : null;

  return (
    <div
      ref={containerRef}
      className="relative inline-flex items-center"
      onMouseEnter={handleMouseEnter}
      onMouseLeave={handleMouseLeave}
    >
      {/* Floating Facebook-style 7-emoji selector */}
      {open && (
        <div
          role="toolbar"
          aria-label="Choose a reaction"
          className="animate-reaction-tray absolute bottom-full left-0 mb-2 z-40 flex items-center gap-0.5 sm:gap-1 px-2 py-1.5 rounded-full bg-neutral-900 border border-neutral-700/90 shadow-[0_10px_30px_rgba(0,0,0,0.85)] max-w-[calc(100vw-2rem)]"
        >
          {REACTIONS.map((reaction, idx) => {
            const isSelected = selectedReaction === reaction.type;
            const isHovered = hoveredType === reaction.type;
            return (
              <button
                key={reaction.type}
                type="button"
                aria-label={reaction.label}
                aria-pressed={isSelected}
                onMouseEnter={() => setHoveredType(reaction.type)}
                onMouseLeave={() => setHoveredType(null)}
                onFocus={() => setHoveredType(reaction.type)}
                onBlur={() => setHoveredType(null)}
                onClick={(e) => {
                  e.stopPropagation();
                  handlePick(reaction.type);
                }}
                style={{ animationDelay: `${idx * 24}ms` }}
                className={`animate-reaction-emoji relative w-9 h-9 sm:w-10 sm:h-10 rounded-full flex items-center justify-center transition-transform duration-150 ease-out select-none shrink-0 ${
                  isHovered ? 'scale-125 -translate-y-1.5 z-10' : 'hover:scale-125 hover:-translate-y-1.5'
                } ${isSelected ? 'bg-neutral-800 ring-2 ring-white/70' : ''}`}
              >
                {isHovered && (
                  <span className="pointer-events-none absolute -top-7 left-1/2 -translate-x-1/2 px-2 py-0.5 rounded-full bg-black border border-neutral-700 text-[10px] font-semibold text-white whitespace-nowrap shadow-md">
                    {reaction.label}
                  </span>
                )}
                <span className="text-[22px] sm:text-[24px] leading-none">{reaction.emoji}</span>
              </button>
            );
          })}
        </div>
      )}

      {/* Main reaction button: tap toggles Like / removes selected; long-press/hover opens picker */}
      <div className="inline-flex items-center rounded-lg overflow-hidden">
        <button
          type="button"
          disabled={disabled}
          onClick={handleMainClick}
          onTouchStart={handleTouchStart}
          onTouchMove={handleTouchMove}
          onTouchEnd={handleTouchEnd}
          onTouchCancel={handleTouchEnd}
          onContextMenu={(e) => {
            if (!disabled) {
              e.preventDefault();
              setOpen(true);
            }
          }}
          aria-pressed={Boolean(activeMeta)}
          className={`min-h-[40px] inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap select-none disabled:opacity-50 ${
            activeMeta
              ? `${activeMeta.textClass} ${activeMeta.bgClass} rounded-l-lg`
              : 'text-neutral-400 hover:text-white hover:bg-neutral-900 rounded-l-lg'
          }`}
        >
          {activeMeta ? (
            <>
              <span className="text-[15px] leading-none">{activeMeta.emoji}</span>
              <span className="font-semibold">{activeMeta.label}</span>
            </>
          ) : (
            <>
              <ThumbsUp className="w-4 h-4 shrink-0" />
              <span>Like</span>
            </>
          )}
        </button>

        {/* Explicit picker toggle so desktop/mobile clickers can also open reactions cleanly */}
        <button
          type="button"
          disabled={disabled}
          onClick={(e) => {
            e.stopPropagation();
            setOpen((v) => !v);
          }}
          aria-label="Choose reaction"
          aria-expanded={open}
          className={`min-h-[40px] px-1.5 py-1.5 transition-colors rounded-r-lg disabled:opacity-50 ${
            activeMeta
              ? `${activeMeta.textClass} ${activeMeta.bgClass} hover:brightness-110`
              : 'text-neutral-500 hover:text-white hover:bg-neutral-900'
          }`}
        >
          <ChevronUp className={`w-3.5 h-3.5 transition-transform duration-150 ${open ? 'rotate-180' : ''}`} />
        </button>
      </div>
    </div>
  );
};
