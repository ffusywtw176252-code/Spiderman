import React, { useEffect } from 'react';
import { Copy, EyeOff, Forward, Trash2, X } from 'lucide-react';

interface MessageContextMenuProps {
  open: boolean;
  isDeleted: boolean;
  canCopy: boolean;
  canForward: boolean;
  canDeleteForEveryone: boolean;
  deleteForEveryoneLabel?: string;
  previewText?: string;
  onClose: () => void;
  onCopy: () => void;
  onForward: () => void;
  onDeleteForMe: () => void;
  onDeleteForEveryone: () => void;
}

export const MessageContextMenu: React.FC<MessageContextMenuProps> = ({
  open,
  isDeleted,
  canCopy,
  canForward,
  canDeleteForEveryone,
  deleteForEveryoneLabel = 'Delete for Everyone',
  previewText,
  onClose,
  onCopy,
  onForward,
  onDeleteForMe,
  onDeleteForEveryone,
}) => {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[70] flex items-end sm:items-center justify-center bg-black/75 backdrop-blur-xs p-0 sm:p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Message options"
    >
      <div
        className="w-full sm:max-w-xs bg-neutral-950 border border-neutral-800 rounded-t-2xl sm:rounded-2xl overflow-hidden pb-[max(0.5rem,env(safe-area-inset-bottom))]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-3 px-4 py-3 border-b border-neutral-900">
          <div className="min-w-0">
            <div className="text-xs font-semibold text-white">Message Options</div>
            {previewText && (
              <p className="text-[11px] text-neutral-500 truncate mt-0.5">{previewText}</p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close menu"
            className="p-1.5 rounded-lg text-neutral-500 hover:text-white hover:bg-neutral-900 shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-1.5 space-y-0.5">
          {!isDeleted && canCopy && (
            <button
              type="button"
              onClick={() => {
                onCopy();
                onClose();
              }}
              className="w-full min-h-[44px] px-3.5 rounded-xl flex items-center gap-3 text-sm text-neutral-100 hover:bg-neutral-900 transition-colors text-left"
            >
              <Copy className="w-4 h-4 text-neutral-400 shrink-0" />
              <span>Copy</span>
            </button>
          )}

          {!isDeleted && canForward && (
            <button
              type="button"
              onClick={() => {
                onForward();
                onClose();
              }}
              className="w-full min-h-[44px] px-3.5 rounded-xl flex items-center gap-3 text-sm text-neutral-100 hover:bg-neutral-900 transition-colors text-left"
            >
              <Forward className="w-4 h-4 text-neutral-400 shrink-0" />
              <span>Forward</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => {
              onDeleteForMe();
              onClose();
            }}
            className="w-full min-h-[44px] px-3.5 rounded-xl flex items-center gap-3 text-sm text-neutral-200 hover:bg-neutral-900 transition-colors text-left"
          >
            <EyeOff className="w-4 h-4 text-neutral-400 shrink-0" />
            <span>Delete for Me</span>
          </button>

          {!isDeleted && canDeleteForEveryone && (
            <button
              type="button"
              onClick={() => {
                onDeleteForEveryone();
                onClose();
              }}
              className="w-full min-h-[44px] px-3.5 rounded-xl flex items-center gap-3 text-sm text-rose-400 hover:bg-rose-950/30 transition-colors text-left font-medium"
            >
              <Trash2 className="w-4 h-4 shrink-0" />
              <span>{deleteForEveryoneLabel}</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
