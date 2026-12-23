import React, { useMemo, useState } from 'react';
import { Check, Forward, Loader2, Search, Send, Users, X } from 'lucide-react';
import { Avatar } from './Avatar.tsx';
import { GroupAvatar } from './GroupAvatar.tsx';
import type {
  MessageType,
  RealtimeFriend,
  RealtimeUserProfile,
  UserGroupEntry,
} from '../lib/types.ts';

export interface ForwardPayload {
  type: MessageType;
  text: string;
  linkUrl: string | null;
  mediaBlob: Blob | null;
  audioDurationSec: number | null;
  fromLabel: string;
  deletedForEveryone?: boolean;
}

interface ForwardMessageModalProps {
  open: boolean;
  payload: ForwardPayload | null;
  friends: RealtimeFriend[];
  usersById: Record<string, RealtimeUserProfile>;
  groups: UserGroupEntry[];
  onClose: () => void;
  onConfirm: (targets: { friendUids: string[]; groupIds: string[] }) => Promise<void>;
}

export const ForwardMessageModal: React.FC<ForwardMessageModalProps> = ({
  open,
  payload,
  friends,
  usersById,
  groups,
  onClose,
  onConfirm,
}) => {
  const [query, setQuery] = useState('');
  const [selectedFriends, setSelectedFriends] = useState<string[]>([]);
  const [selectedGroups, setSelectedGroups] = useState<string[]>([]);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const normalized = query.trim().toLowerCase();

  const filteredFriends = useMemo(
    () =>
      friends.filter((f) => {
        if (!normalized) return true;
        const u = usersById[f.friendUid];
        return (
          u?.displayName?.toLowerCase().includes(normalized) ||
          u?.username?.toLowerCase().includes(normalized)
        );
      }),
    [friends, usersById, normalized],
  );

  const filteredGroups = useMemo(
    () =>
      groups.filter((g) => {
        if (!normalized) return true;
        return g.name.toLowerCase().includes(normalized);
      }),
    [groups, normalized],
  );

  if (!open || !payload) return null;

  if (payload.deletedForEveryone) {
    return (
      <div
        className="fixed inset-0 z-[75] flex items-center justify-center bg-black/80 backdrop-blur-xs p-4"
        onClick={onClose}
      >
        <div
          className="w-full max-w-sm bg-neutral-950 border border-neutral-800 rounded-2xl p-5 space-y-3"
          onClick={(e) => e.stopPropagation()}
        >
          <h2 className="text-sm font-semibold text-white">Cannot forward message</h2>
          <p className="text-xs text-neutral-400">
            This message was deleted for everyone and cannot be forwarded.
          </p>
          <button
            type="button"
            onClick={onClose}
            className="w-full min-h-[40px] rounded-xl bg-white text-black text-xs font-semibold"
          >
            Close
          </button>
        </div>
      </div>
    );
  }

  const toggleFriend = (uid: string) => {
    setSelectedFriends((prev) =>
      prev.includes(uid) ? prev.filter((id) => id !== uid) : [...prev, uid],
    );
  };

  const toggleGroup = (gid: string) => {
    setSelectedGroups((prev) =>
      prev.includes(gid) ? prev.filter((id) => id !== gid) : [...prev, gid],
    );
  };

  const totalSelected = selectedFriends.length + selectedGroups.length;

  const handleSubmit = async () => {
    if (totalSelected === 0) return;
    setSending(true);
    setError(null);
    try {
      await onConfirm({ friendUids: selectedFriends, groupIds: selectedGroups });
      setSelectedFriends([]);
      setSelectedGroups([]);
      setQuery('');
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not forward message.');
    } finally {
      setSending(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[75] flex items-end sm:items-center justify-center bg-black/80 backdrop-blur-xs p-0 sm:p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Forward message"
    >
      <div
        className="w-full sm:max-w-md max-h-[85dvh] bg-neutral-950 border border-neutral-800 rounded-t-2xl sm:rounded-2xl flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-4 py-3.5 border-b border-neutral-900 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <Forward className="w-4 h-4 text-neutral-300 shrink-0" />
            <h2 className="text-sm font-semibold text-white truncate">Forward Message</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="p-1.5 rounded-lg text-neutral-500 hover:text-white hover:bg-neutral-900"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="px-4 py-2.5 border-b border-neutral-900 shrink-0">
          <div className="relative">
            <Search className="w-4 h-4 text-neutral-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search friends or groups…"
              className="w-full min-h-[40px] pl-9 pr-3 rounded-xl bg-black border border-neutral-800 text-sm text-white placeholder:text-neutral-600 focus:outline-none focus:border-neutral-600"
            />
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-3 space-y-4">
          {error && (
            <p className="text-xs text-rose-300 bg-rose-950/30 border border-rose-500/30 rounded-lg px-3 py-2">
              {error}
            </p>
          )}

          {filteredFriends.length > 0 && (
            <div className="space-y-1">
              <div className="px-1.5 text-[11px] font-medium text-neutral-500">Friends</div>
              {filteredFriends.map((fr) => {
                const u = usersById[fr.friendUid];
                const name = u?.displayName || 'Member';
                const checked = selectedFriends.includes(fr.friendUid);
                return (
                  <button
                    key={fr.friendUid}
                    type="button"
                    onClick={() => toggleFriend(fr.friendUid)}
                    className={`w-full px-2.5 py-2.5 rounded-xl flex items-center gap-3 text-left transition-colors ${
                      checked ? 'bg-neutral-900 border border-neutral-700' : 'hover:bg-neutral-900/60 border border-transparent'
                    }`}
                  >
                    <Avatar userId={fr.friendUid} remoteUrl={u?.photoURL || null} name={name} size="sm" />
                    <div className="min-w-0 flex-1">
                      <div className="text-sm font-medium text-white truncate">{name}</div>
                      <div className="text-xs text-neutral-500 truncate">
                        @{u?.username || fr.friendUid.slice(0, 8)}
                      </div>
                    </div>
                    <div
                      className={`w-5 h-5 rounded-full border flex items-center justify-center shrink-0 ${
                        checked ? 'bg-white border-white text-black' : 'border-neutral-700'
                      }`}
                    >
                      {checked && <Check className="w-3 h-3" />}
                    </div>
                  </button>
                );
              })}
            </div>
          )}

          {filteredGroups.length > 0 && (
            <div className="space-y-1">
              <div className="px-1.5 text-[11px] font-medium text-neutral-500">Groups</div>
              {filteredGroups.map((g) => {
                const checked = selectedGroups.includes(g.groupId);
                return (
                  <button
                    key={g.groupId}
                    type="button"
                    onClick={() => toggleGroup(g.groupId)}
                    className={`w-full px-2.5 py-2.5 rounded-xl flex items-center gap-3 text-left transition-colors ${
                      checked ? 'bg-neutral-900 border border-neutral-700' : 'hover:bg-neutral-900/60 border border-transparent'
                    }`}
                  >
                    <GroupAvatar groupId={g.groupId} name={g.name} size="sm" />
                    <div className="min-w-0 flex-1">
                      <div className="text-sm font-medium text-white truncate">{g.name}</div>
                      <div className="text-xs text-neutral-500 flex items-center gap-1">
                        <Users className="w-3 h-3" />
                        <span className="capitalize">{g.privacy}</span>
                      </div>
                    </div>
                    <div
                      className={`w-5 h-5 rounded-full border flex items-center justify-center shrink-0 ${
                        checked ? 'bg-white border-white text-black' : 'border-neutral-700'
                      }`}
                    >
                      {checked && <Check className="w-3 h-3" />}
                    </div>
                  </button>
                );
              })}
            </div>
          )}

          {filteredFriends.length === 0 && filteredGroups.length === 0 && (
            <p className="py-10 text-center text-xs text-neutral-500">
              No matching friends or groups found.
            </p>
          )}
        </div>

        <div className="px-4 py-3 border-t border-neutral-900 pb-[max(0.75rem,env(safe-area-inset-bottom))] flex items-center justify-between gap-3 shrink-0">
          <span className="text-xs text-neutral-500">
            {totalSelected === 0 ? 'Select recipients' : `${totalSelected} selected`}
          </span>
          <button
            type="button"
            disabled={totalSelected === 0 || sending}
            onClick={() => void handleSubmit()}
            className="min-h-[40px] px-4 rounded-xl bg-white text-black text-xs font-semibold inline-flex items-center gap-2 hover:bg-neutral-200 disabled:opacity-40"
          >
            {sending ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
            <span>Forward</span>
          </button>
        </div>
      </div>
    </div>
  );
};
