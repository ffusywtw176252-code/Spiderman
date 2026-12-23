import React, { useEffect, useRef, useState } from 'react';
import { Camera, Check, Globe, Loader2, Lock, Users, X } from 'lucide-react';
import { Avatar } from './Avatar.tsx';
import { createGroup } from '../lib/groupsDb.ts';
import type {
  GroupPrivacy,
  GroupRecord,
  RealtimeFriend,
  RealtimeUserProfile,
} from '../lib/types.ts';
import { validateImageFile } from '../lib/validation.ts';

interface GroupCreateModalProps {
  open: boolean;
  creatorUid: string;
  friends: RealtimeFriend[];
  usersById: Record<string, RealtimeUserProfile>;
  onClose: () => void;
  onCreated: (group: GroupRecord) => void;
}

export const GroupCreateModal: React.FC<GroupCreateModalProps> = ({
  open,
  creatorUid,
  friends,
  usersById,
  onClose,
  onCreated,
}) => {
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [privacy, setPrivacy] = useState<GroupPrivacy>('public');
  const [requireApproval, setRequireApproval] = useState(false);
  const [selectedMembers, setSelectedMembers] = useState<string[]>([]);
  const [photoFile, setPhotoFile] = useState<File | null>(null);
  const [photoPreview, setPhotoPreview] = useState('');
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    return () => {
      if (photoPreview) URL.revokeObjectURL(photoPreview);
    };
  }, [photoPreview]);

  if (!open) return null;

  const handlePhotoChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const err = validateImageFile(file);
    if (err) {
      setError(err);
      return;
    }
    setError(null);
    if (photoPreview) URL.revokeObjectURL(photoPreview);
    setPhotoFile(file);
    setPhotoPreview(URL.createObjectURL(file));
  };

  const toggleMember = (uid: string) => {
    setSelectedMembers((prev) =>
      prev.includes(uid) ? prev.filter((id) => id !== uid) : [...prev, uid],
    );
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      setError('Enter a group name.');
      return;
    }
    setCreating(true);
    setError(null);
    try {
      const created = await createGroup({
        creatorId: creatorUid,
        name,
        description,
        privacy,
        requireApproval: privacy === 'public' ? requireApproval : true,
        photoFile,
        memberUids: selectedMembers,
      });
      setName('');
      setDescription('');
      setPrivacy('public');
      setRequireApproval(false);
      setSelectedMembers([]);
      setPhotoFile(null);
      if (photoPreview) URL.revokeObjectURL(photoPreview);
      setPhotoPreview('');
      onCreated(created);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create group.');
    } finally {
      setCreating(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[75] flex items-end sm:items-center justify-center bg-black/80 backdrop-blur-xs p-0 sm:p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Create group"
    >
      <form
        onSubmit={(e) => void handleCreate(e)}
        onClick={(e) => e.stopPropagation()}
        className="w-full sm:max-w-md max-h-[90dvh] bg-neutral-950 border border-neutral-800 rounded-t-2xl sm:rounded-2xl flex flex-col overflow-hidden"
      >
        <div className="px-4 py-3.5 border-b border-neutral-900 flex items-center justify-between shrink-0">
          <h2 className="text-sm font-semibold text-white">Create Group</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="p-1.5 rounded-lg text-neutral-500 hover:text-white hover:bg-neutral-900"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-4 space-y-4">
          {error && (
            <p className="text-xs text-rose-300 bg-rose-950/30 border border-rose-500/30 rounded-lg px-3 py-2">
              {error}
            </p>
          )}

          {/* Group Profile Photo */}
          <div className="flex items-center gap-3.5">
            <input
              ref={fileRef}
              type="file"
              accept="image/jpeg,image/png,image/webp"
              className="hidden"
              onChange={handlePhotoChange}
            />
            <button
              type="button"
              onClick={() => fileRef.current?.click()}
              className="w-16 h-16 rounded-full bg-black border border-neutral-700 overflow-hidden flex items-center justify-center text-neutral-400 hover:border-neutral-500 shrink-0"
              aria-label="Choose group profile photo"
            >
              {photoPreview ? (
                <img src={photoPreview} alt="Group preview" className="w-full h-full object-cover" />
              ) : (
                <Camera className="w-5 h-5" />
              )}
            </button>
            <div className="min-w-0 space-y-1">
              <div className="text-xs font-medium text-white">Group Profile Photo</div>
              <button
                type="button"
                onClick={() => fileRef.current?.click()}
                className="text-xs text-neutral-400 hover:text-white underline underline-offset-2"
              >
                {photoPreview ? 'Change photo' : 'Upload photo (optional)'}
              </button>
            </div>
          </div>

          <label className="block space-y-1.5 text-xs text-neutral-400">
            <span>Group Name</span>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value.slice(0, 80))}
              placeholder="Enter group name…"
              required
              className="w-full min-h-[42px] rounded-xl bg-black border border-neutral-800 px-3 text-sm text-white placeholder:text-neutral-600 focus:outline-none focus:border-neutral-600"
            />
          </label>

          <label className="block space-y-1.5 text-xs text-neutral-400">
            <span>Group Description</span>
            <textarea
              value={description}
              onChange={(e) => setDescription(e.target.value.slice(0, 500))}
              rows={2}
              placeholder="What is this group about?"
              className="w-full rounded-xl bg-black border border-neutral-800 px-3 py-2 text-sm text-white placeholder:text-neutral-600 focus:outline-none focus:border-neutral-600 resize-none"
            />
          </label>

          {/* Group Privacy */}
          <div className="space-y-2">
            <div className="text-xs text-neutral-400">Group Privacy</div>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setPrivacy('public')}
                className={`p-3 rounded-xl border text-left transition-colors ${
                  privacy === 'public'
                    ? 'border-white bg-neutral-900 text-white'
                    : 'border-neutral-800 bg-black text-neutral-400 hover:border-neutral-700'
                }`}
              >
                <div className="flex items-center gap-1.5 text-xs font-semibold">
                  <Globe className="w-3.5 h-3.5" />
                  <span>Public</span>
                </div>
                <p className="text-[11px] opacity-70 mt-1">Discoverable by anyone</p>
              </button>
              <button
                type="button"
                onClick={() => setPrivacy('private')}
                className={`p-3 rounded-xl border text-left transition-colors ${
                  privacy === 'private'
                    ? 'border-white bg-neutral-900 text-white'
                    : 'border-neutral-800 bg-black text-neutral-400 hover:border-neutral-700'
                }`}
              >
                <div className="flex items-center gap-1.5 text-xs font-semibold">
                  <Lock className="w-3.5 h-3.5" />
                  <span>Private</span>
                </div>
                <p className="text-[11px] opacity-70 mt-1">Members & invites only</p>
              </button>
            </div>

            {privacy === 'public' && (
              <label className="flex items-center justify-between gap-3 rounded-xl border border-neutral-800 bg-black px-3 py-2.5 cursor-pointer">
                <div className="min-w-0">
                  <div className="text-xs font-medium text-white">Require approval to join</div>
                  <div className="text-[11px] text-neutral-500">
                    Admins approve requests before new members can chat
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={requireApproval}
                  onChange={(e) => setRequireApproval(e.target.checked)}
                  className="w-4 h-4 accent-white shrink-0"
                />
              </label>
            )}
          </div>

          {/* Select Members */}
          <div className="space-y-2">
            <div className="flex items-center justify-between text-xs text-neutral-400">
              <span>Select Members</span>
              <span className="tabular-nums">{selectedMembers.length} selected</span>
            </div>
            {friends.length === 0 ? (
              <div className="rounded-xl border border-neutral-900 bg-black px-3 py-4 text-center text-xs text-neutral-500">
                <Users className="w-4 h-4 mx-auto mb-1 text-neutral-600" />
                No accepted friends yet. You can add members later.
              </div>
            ) : (
              <div className="max-h-48 overflow-y-auto space-y-1 rounded-xl border border-neutral-900 bg-black p-1.5">
                {friends.map((fr) => {
                  const u = usersById[fr.friendUid];
                  const displayName = u?.displayName || 'Member';
                  const checked = selectedMembers.includes(fr.friendUid);
                  return (
                    <button
                      key={fr.friendUid}
                      type="button"
                      onClick={() => toggleMember(fr.friendUid)}
                      className={`w-full px-2.5 py-2 rounded-lg flex items-center gap-2.5 text-left transition-colors ${
                        checked ? 'bg-neutral-900' : 'hover:bg-neutral-950'
                      }`}
                    >
                      <Avatar userId={fr.friendUid} remoteUrl={u?.photoURL || null} name={displayName} size="xs" />
                      <div className="min-w-0 flex-1">
                        <div className="text-xs font-medium text-white truncate">{displayName}</div>
                        <div className="text-[11px] text-neutral-500 truncate">
                          @{u?.username || fr.friendUid.slice(0, 8)}
                        </div>
                      </div>
                      <div
                        className={`w-4 h-4 rounded-full border flex items-center justify-center shrink-0 ${
                          checked ? 'bg-white border-white text-black' : 'border-neutral-700'
                        }`}
                      >
                        {checked && <Check className="w-2.5 h-2.5" />}
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        <div className="px-4 py-3 border-t border-neutral-900 pb-[max(0.75rem,env(safe-area-inset-bottom))] flex items-center justify-end gap-2 shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[40px] px-4 rounded-xl border border-neutral-800 text-xs text-neutral-300 hover:bg-neutral-900"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={creating || !name.trim()}
            className="min-h-[40px] px-5 rounded-xl bg-white text-black text-xs font-semibold inline-flex items-center gap-2 hover:bg-neutral-200 disabled:opacity-40"
          >
            {creating && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
            <span>Create Group</span>
          </button>
        </div>
      </form>
    </div>
  );
};
