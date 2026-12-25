import React, { useRef, useState } from 'react';
import {
  Camera,
  Check,
  Crown,
  Globe,
  Loader2,
  Lock,
  LogOut,
  ShieldCheck,
  Trash2,
  UserMinus,
  UserPlus,
  X,
} from 'lucide-react';
import { Avatar } from './Avatar.tsx';
import { GroupAvatar } from './GroupAvatar.tsx';
import {
  addGroupMember,
  approveJoinRequest,
  deleteGroup,
  rejectJoinRequest,
  removeGroupMember,
  setGroupMemberRole,
  updateGroupInfo,
  updateGroupPhoto,
} from '../lib/groupsDb.ts';
import type {
  GroupJoinRequestRecord,
  GroupMemberRecord,
  GroupRecord,
  RealtimeFriend,
  RealtimeUserProfile,
} from '../lib/types.ts';
import { validateImageFile } from '../lib/validation.ts';

interface GroupInfoModalProps {
  open: boolean;
  group: GroupRecord;
  myUid: string;
  isAdmin: boolean;
  members: GroupMemberRecord[];
  joinRequests: GroupJoinRequestRecord[];
  friends: RealtimeFriend[];
  usersById: Record<string, RealtimeUserProfile>;
  onClose: () => void;
  onOpenProfile?: (uid: string) => void;
  onGroupDeleted: () => void;
  onLeftGroup: () => void;
}

export const GroupInfoModal: React.FC<GroupInfoModalProps> = ({
  open,
  group,
  myUid,
  isAdmin,
  members,
  joinRequests,
  friends,
  usersById,
  onClose,
  onOpenProfile,
  onGroupDeleted,
  onLeftGroup,
}) => {
  const [name, setName] = useState(group.name);
  const [description, setDescription] = useState(group.description || '');
  const [requireApproval, setRequireApproval] = useState(Boolean(group.requireApproval));
  const [saving, setSaving] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedNote, setSavedNote] = useState<string | null>(null);
  const photoRef = useRef<HTMLInputElement>(null);

  if (!open) return null;

  const memberUidSet = new Set(members.map((m) => m.uid));
  const addableFriends = friends.filter((f) => !memberUidSet.has(f.friendUid));

  const handleSaveInfo = async () => {
    if (!isAdmin) return;
    setSaving(true);
    setError(null);
    setSavedNote(null);
    try {
      await updateGroupInfo({
        groupId: group.id,
        name,
        description,
        privacy: group.privacy,
        requireApproval: group.privacy === 'public' ? requireApproval : true,
        memberUids: members.map((m) => m.uid),
      });
      setSavedNote('Group details updated.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update group.');
    } finally {
      setSaving(false);
    }
  };

  const handlePhotoSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !isAdmin) return;
    const err = validateImageFile(file);
    if (err) {
      setError(err);
      return;
    }
    setSaving(true);
    setError(null);
    setSavedNote(null);
    try {
      await updateGroupPhoto({
        groupId: group.id,
        privacy: group.privacy,
        photoFile: file,
      });
      setSavedNote('Group photo updated.');
    } catch (e2) {
      setError(e2 instanceof Error ? e2.message : 'Could not update group photo.');
    } finally {
      setSaving(false);
    }
  };

  const handleAddMember = async (uid: string) => {
    setBusyId(`add_${uid}`);
    setError(null);
    try {
      await addGroupMember({
        group,
        targetUid: uid,
        addedByUid: myUid,
        role: 'member',
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not add member.');
    } finally {
      setBusyId(null);
    }
  };

  const handleRemoveMember = async (uid: string) => {
    setBusyId(`rm_${uid}`);
    setError(null);
    try {
      await removeGroupMember({ group, targetUid: uid });
      if (uid === myUid) {
        onLeftGroup();
        onClose();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not remove member.');
    } finally {
      setBusyId(null);
    }
  };

  const handleToggleRole = async (member: GroupMemberRecord) => {
    if (!isAdmin || member.uid === myUid) return;
    setBusyId(`role_${member.uid}`);
    setError(null);
    try {
      await setGroupMemberRole({
        groupId: group.id,
        targetUid: member.uid,
        role: member.role === 'admin' ? 'member' : 'admin',
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update role.');
    } finally {
      setBusyId(null);
    }
  };

  const handleApproveRequest = async (req: GroupJoinRequestRecord) => {
    setBusyId(`req_${req.uid}`);
    setError(null);
    try {
      await approveJoinRequest({ group, request: req, adminUid: myUid });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not approve request.');
    } finally {
      setBusyId(null);
    }
  };

  const handleRejectRequest = async (req: GroupJoinRequestRecord) => {
    setBusyId(`req_${req.uid}`);
    setError(null);
    try {
      await rejectJoinRequest({ groupId: group.id, targetUid: req.uid });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not reject request.');
    } finally {
      setBusyId(null);
    }
  };

  const handleDeleteGroup = async () => {
    if (!isAdmin) return;
    setSaving(true);
    setError(null);
    try {
      await deleteGroup({
        groupId: group.id,
        privacy: group.privacy,
        memberUids: members.map((m) => m.uid),
      });
      onGroupDeleted();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not delete group.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[75] flex items-end sm:items-center justify-center bg-black/80 backdrop-blur-xs p-0 sm:p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Group info and settings"
    >
      <div
        className="w-full sm:max-w-md max-h-[90dvh] bg-neutral-950 border border-neutral-800 rounded-t-2xl sm:rounded-2xl flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-4 py-3.5 border-b border-neutral-900 flex items-center justify-between shrink-0">
          <h2 className="text-sm font-semibold text-white">Group Info</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="p-1.5 rounded-lg text-neutral-500 hover:text-white hover:bg-neutral-900"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-4 space-y-5">
          {error && (
            <p className="text-xs text-rose-300 bg-rose-950/30 border border-rose-500/30 rounded-lg px-3 py-2">
              {error}
            </p>
          )}
          {savedNote && (
            <p className="text-xs text-emerald-300 bg-emerald-950/30 border border-emerald-500/30 rounded-lg px-3 py-2">
              {savedNote}
            </p>
          )}

          {/* Header Photo & Privacy */}
          <div className="flex items-center gap-3.5">
            <div className="relative shrink-0">
              <GroupAvatar
                groupId={group.id}
                name={group.name}
                hasPhoto={group.hasPhoto}
                photoMimeType={group.photoMimeType}
                photoChunks={group.photoChunks}
                versionKey={group.updatedAt}
                size="lg"
              />
              {isAdmin && (
                <>
                  <input
                    ref={photoRef}
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    className="hidden"
                    onChange={(e) => void handlePhotoSelect(e)}
                  />
                  <button
                    type="button"
                    onClick={() => photoRef.current?.click()}
                    aria-label="Change group photo"
                    className="absolute -bottom-1 -right-1 w-7 h-7 rounded-full bg-white text-black flex items-center justify-center border border-black"
                  >
                    <Camera className="w-3.5 h-3.5" />
                  </button>
                </>
              )}
            </div>
            <div className="min-w-0 flex-1 space-y-1">
              <div className="text-base font-semibold text-white truncate">{group.name}</div>
              <div className="flex items-center gap-2 text-xs text-neutral-400">
                <span className="inline-flex items-center gap-1 capitalize">
                  {group.privacy === 'public' ? (
                    <Globe className="w-3 h-3" />
                  ) : (
                    <Lock className="w-3 h-3" />
                  )}
                  {group.privacy}
                </span>
                <span>·</span>
                <span className="tabular-nums">{members.length} members</span>
              </div>
            </div>
          </div>

          {/* Admin Edit Form */}
          {isAdmin ? (
            <div className="space-y-3 rounded-xl border border-neutral-900 bg-black p-3">
              <div className="text-xs font-semibold text-white flex items-center gap-1.5">
                <ShieldCheck className="w-3.5 h-3.5 text-neutral-400" />
                <span>Admin Settings</span>
              </div>
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value.slice(0, 80))}
                placeholder="Group name"
                className="w-full min-h-[40px] rounded-lg bg-neutral-950 border border-neutral-800 px-3 text-sm text-white focus:outline-none focus:border-neutral-600"
              />
              <textarea
                value={description}
                onChange={(e) => setDescription(e.target.value.slice(0, 500))}
                rows={2}
                placeholder="Group description"
                className="w-full rounded-lg bg-neutral-950 border border-neutral-800 px-3 py-2 text-sm text-white focus:outline-none focus:border-neutral-600 resize-none"
              />
              {group.privacy === 'public' && (
                <label className="flex items-center justify-between gap-2 text-xs text-neutral-300 cursor-pointer">
                  <span>Require approval to join</span>
                  <input
                    type="checkbox"
                    checked={requireApproval}
                    onChange={(e) => setRequireApproval(e.target.checked)}
                    className="w-4 h-4 accent-white"
                  />
                </label>
              )}
              <button
                type="button"
                disabled={saving || !name.trim()}
                onClick={() => void handleSaveInfo()}
                className="w-full min-h-[38px] rounded-lg bg-white text-black text-xs font-semibold hover:bg-neutral-200 disabled:opacity-40"
              >
                {saving ? 'Saving…' : 'Save Changes'}
              </button>
            </div>
          ) : (
            group.description && (
              <p className="text-xs text-neutral-300 leading-relaxed whitespace-pre-wrap">
                {group.description}
              </p>
            )
          )}

          {/* Join Requests (Admin Only) */}
          {isAdmin && joinRequests.length > 0 && (
            <div className="space-y-2">
              <div className="text-xs font-semibold text-white">
                Pending Join Requests ({joinRequests.length})
              </div>
              <div className="space-y-1.5">
                {joinRequests.map((req) => (
                  <div
                    key={req.uid}
                    className="flex items-center justify-between gap-2 rounded-xl border border-neutral-900 bg-black px-3 py-2.5"
                  >
                    <button
                      type="button"
                      onClick={() => onOpenProfile?.(req.uid)}
                      className="flex items-center gap-2.5 min-w-0 text-left group"
                    >
                      <Avatar userId={req.uid} name={req.displayName} size="xs" />
                      <div className="min-w-0">
                        <div className="text-xs font-medium text-white truncate group-hover:underline">
                          {req.displayName}
                        </div>
                        <div className="text-[11px] text-neutral-500 truncate">@{req.username}</div>
                      </div>
                    </button>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        disabled={busyId === `req_${req.uid}`}
                        onClick={() => void handleApproveRequest(req)}
                        className="px-2.5 py-1.5 rounded-lg bg-white text-black text-[11px] font-semibold inline-flex items-center gap-1"
                      >
                        <Check className="w-3 h-3" />
                        Approve
                      </button>
                      <button
                        type="button"
                        disabled={busyId === `req_${req.uid}`}
                        onClick={() => void handleRejectRequest(req)}
                        className="px-2.5 py-1.5 rounded-lg border border-neutral-800 text-neutral-300 text-[11px]"
                      >
                        Reject
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Members List */}
          <div className="space-y-2">
            <div className="text-xs font-semibold text-white">Members ({members.length})</div>
            <div className="space-y-1.5">
              {members.map((m) => {
                const u = usersById[m.uid];
                const label = m.uid === myUid ? `${u?.displayName || 'You'} (You)` : u?.displayName || 'Member';
                const memberIsAdmin = m.role === 'admin';
                return (
                  <div
                    key={m.uid}
                    className="flex items-center justify-between gap-2 rounded-xl border border-neutral-900 bg-black px-3 py-2"
                  >
                    <button
                      type="button"
                      onClick={() => onOpenProfile?.(m.uid)}
                      className="flex items-center gap-2.5 min-w-0 text-left group"
                    >
                      <Avatar userId={m.uid} remoteUrl={u?.photoURL || null} name={label} size="xs" />
                      <div className="min-w-0">
                        <div className="text-xs font-medium text-white truncate flex items-center gap-1.5">
                          <span className="truncate group-hover:underline">{label}</span>
                          {memberIsAdmin && (
                            <span className="inline-flex items-center gap-0.5 text-[10px] font-semibold text-amber-300 shrink-0">
                              <Crown className="w-2.5 h-2.5" />
                              Admin
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-neutral-500 truncate">
                          @{u?.username || m.uid.slice(0, 8)}
                        </div>
                      </div>
                    </button>

                    {isAdmin && m.uid !== myUid && (
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          disabled={busyId === `role_${m.uid}`}
                          onClick={() => void handleToggleRole(m)}
                          title={memberIsAdmin ? 'Demote to member' : 'Promote to admin'}
                          className="px-2 py-1 rounded-lg border border-neutral-800 text-[10px] text-neutral-300 hover:bg-neutral-900"
                        >
                          {memberIsAdmin ? 'Demote' : 'Make Admin'}
                        </button>
                        <button
                          type="button"
                          disabled={busyId === `rm_${m.uid}`}
                          onClick={() => void handleRemoveMember(m.uid)}
                          aria-label="Remove member"
                          className="p-1.5 rounded-lg text-neutral-500 hover:text-rose-400 hover:bg-neutral-900"
                        >
                          <UserMinus className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {/* Add / Invite Accepted Friends */}
          {addableFriends.length > 0 && (
            <div className="space-y-2">
              <div className="text-xs font-semibold text-white">Add Friends</div>
              <div className="space-y-1.5 max-h-40 overflow-y-auto">
                {addableFriends.map((fr) => {
                  const u = usersById[fr.friendUid];
                  const dName = u?.displayName || 'Member';
                  return (
                    <div
                      key={fr.friendUid}
                      className="flex items-center justify-between gap-2 rounded-xl border border-neutral-900 bg-black px-3 py-2"
                    >
                      <button
                        type="button"
                        onClick={() => onOpenProfile?.(fr.friendUid)}
                        className="flex items-center gap-2.5 min-w-0 text-left group"
                      >
                        <Avatar userId={fr.friendUid} remoteUrl={u?.photoURL || null} name={dName} size="xs" />
                        <div className="min-w-0">
                          <div className="text-xs font-medium text-white truncate group-hover:underline">
                            {dName}
                          </div>
                          <div className="text-[11px] text-neutral-500 truncate">
                            @{u?.username || fr.friendUid.slice(0, 8)}
                          </div>
                        </div>
                      </button>
                      <button
                        type="button"
                        disabled={busyId === `add_${fr.friendUid}`}
                        onClick={() => void handleAddMember(fr.friendUid)}
                        className="px-2.5 py-1.5 rounded-lg bg-neutral-900 border border-neutral-800 text-[11px] text-white inline-flex items-center gap-1 hover:bg-neutral-800 shrink-0"
                      >
                        {busyId === `add_${fr.friendUid}` ? (
                          <Loader2 className="w-3 h-3 animate-spin" />
                        ) : (
                          <UserPlus className="w-3 h-3" />
                        )}
                        <span>Add</span>
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Leave / Delete Group */}
          <div className="pt-2 border-t border-neutral-900 space-y-2">
            <button
              type="button"
              onClick={() => void handleRemoveMember(myUid)}
              className="w-full min-h-[40px] rounded-xl border border-neutral-800 text-xs text-neutral-300 hover:bg-neutral-900 inline-flex items-center justify-center gap-2"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>Leave Group</span>
            </button>

            {isAdmin &&
              (confirmDelete ? (
                <div className="rounded-xl border border-rose-500/30 bg-rose-950/20 p-3 space-y-2">
                  <p className="text-xs text-rose-200">
                    Delete this group and all its messages permanently?
                  </p>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setConfirmDelete(false)}
                      className="flex-1 min-h-[36px] rounded-lg border border-neutral-800 text-xs text-neutral-300"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => void handleDeleteGroup()}
                      className="flex-1 min-h-[36px] rounded-lg bg-rose-600 text-white text-xs font-semibold hover:bg-rose-500"
                    >
                      Delete Group
                    </button>
                  </div>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmDelete(true)}
                  className="w-full min-h-[40px] rounded-xl border border-rose-500/30 text-xs text-rose-400 hover:bg-rose-950/20 inline-flex items-center justify-center gap-2"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Delete Group</span>
                </button>
              ))}
          </div>
        </div>
      </div>
    </div>
  );
};
