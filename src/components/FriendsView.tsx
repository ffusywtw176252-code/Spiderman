import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Clock,
  Loader2,
  MessageCircle,
  Plus,
  Search,
  Trash2,
  UserCheck,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { Avatar } from './Avatar.tsx';
import { useLocalApp } from '../contexts/LocalAppContext.tsx';
import { subscribeUpdates } from '../lib/backgroundSync.ts';
import {
  addLocalFriendEntry,
  listDirectoryProfiles,
  listFriendEntries,
  removeFriendship,
  sendFriendRequest,
  updateFriendshipStatus,
} from '../lib/localDb.ts';
import {
  acceptRealtimeFriendRequest,
  cancelRealtimeFriendRequest,
  friendlyRealtimeError,
  getRealtimeUser,
  isRealtimeDbConfigured,
  rejectRealtimeFriendRequest,
  removeRealtimeFriend,
  searchRealtimeUsers,
  sendRealtimeFriendRequest,
  subscribeFriends,
  subscribeIncomingRequests,
  subscribeSentRequests,
} from '../lib/realtimeDb.ts';
import type {
  LocalFriendEntry,
  LocalProfile,
  RealtimeFriend,
  RealtimeFriendRequest,
  RealtimeUserProfile,
} from '../lib/types.ts';
import {
  localFriendSchema,
  MAX_BIO_LEN,
  MAX_DISPLAY_NAME_LEN,
  MAX_USERNAME_LEN,
} from '../lib/validation.ts';
import { extractErrorMessage } from '../lib/utils.ts';

interface FriendsViewProps {
  onOpenProfile: (id: string) => void;
  onMessagePeer?: (id: string) => void;
  onIncomingCountChange?: (count: number) => void;
}

export const FriendsView: React.FC<FriendsViewProps> = ({
  onOpenProfile,
  onMessagePeer,
  onIncomingCountChange,
}) => {
  const { authUser } = useLocalApp();
  const useRealtime = Boolean(authUser && isRealtimeDbConfigured());

  // Local-only fallback state (when not signed in)
  const [entries, setEntries] = useState<LocalFriendEntry[]>([]);
  const [directoryProfiles, setDirectoryProfiles] = useState<LocalProfile[]>([]);

  // Real-time Firebase RTDB state (when signed in)
  const [rtIncoming, setRtIncoming] = useState<RealtimeFriendRequest[]>([]);
  const [rtSent, setRtSent] = useState<RealtimeFriendRequest[]>([]);
  const [rtFriends, setRtFriends] = useState<RealtimeFriend[]>([]);
  const [rtUsersById, setRtUsersById] = useState<Record<string, RealtimeUserProfile>>({});
  const [rtSearchResults, setRtSearchResults] = useState<RealtimeUserProfile[]>([]);
  const [rtSearching, setRtSearching] = useState(false);

  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [requestBusyId, setRequestBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [modalError, setModalError] = useState<string | null>(null);

  const [showAddModal, setShowAddModal] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [showManualForm, setShowManualForm] = useState(false);
  const [displayName, setDisplayName] = useState('');
  const [username, setUsername] = useState('');
  const [bio, setBio] = useState('');
  const [addKind, setAddKind] = useState<'accepted' | 'pending_in'>('pending_in');
  const [adding, setAdding] = useState(false);

  const searchInputRef = useRef<HTMLInputElement>(null);
  const rtUsersRef = useRef<Record<string, RealtimeUserProfile>>({});

  useEffect(() => {
    rtUsersRef.current = rtUsersById;
  }, [rtUsersById]);

  const ensureRtUsersLoaded = useCallback(async (uids: string[]) => {
    const missing = Array.from(new Set(uids.filter((id) => id && !rtUsersRef.current[id])));
    if (missing.length === 0) return;

    const fetched = await Promise.all(
      missing.map(async (uid) => {
        try {
          return await getRealtimeUser(uid);
        } catch {
          return null;
        }
      }),
    );

    const patch: Record<string, RealtimeUserProfile> = {};
    for (const user of fetched) {
      if (user?.uid) patch[user.uid] = user;
    }
    if (Object.keys(patch).length > 0) {
      setRtUsersById((prev) => ({ ...prev, ...patch }));
    }
  }, []);

  // Load local-only data when signed out
  const loadLocalFriends = useCallback(async () => {
    setError(null);
    try {
      const [list, profiles] = await Promise.all([
        listFriendEntries(),
        listDirectoryProfiles(),
      ]);
      setEntries(list);
      setDirectoryProfiles(profiles);
      const pendingIn = list.filter((e) => e.friendship.status === 'pending_in').length;
      onIncomingCountChange?.(pendingIn);
    } catch (err) {
      setError(extractErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [onIncomingCountChange]);

  useEffect(() => {
    if (useRealtime && authUser) {
      setLoading(true);
      setError(null);
      let resolvedCount = 0;
      const markReady = () => {
        resolvedCount += 1;
        if (resolvedCount >= 3) setLoading(false);
      };

      const onErr = (err: unknown) => {
        setError(friendlyRealtimeError(err));
        setLoading(false);
      };

      const unsubIn = subscribeIncomingRequests(
        authUser.uid,
        (list) => {
          setRtIncoming(list);
          onIncomingCountChange?.(list.length);
          void ensureRtUsersLoaded(list.map((r) => r.fromUid));
          markReady();
        },
        onErr,
      );

      const unsubSent = subscribeSentRequests(
        authUser.uid,
        (list) => {
          setRtSent(list);
          void ensureRtUsersLoaded(list.map((r) => r.toUid));
          markReady();
        },
        onErr,
      );

      const unsubFriends = subscribeFriends(
        authUser.uid,
        (list) => {
          setRtFriends(list);
          void ensureRtUsersLoaded(list.map((f) => f.friendUid));
          markReady();
        },
        onErr,
      );

      return () => {
        unsubIn();
        unsubSent();
        unsubFriends();
      };
    }

    void loadLocalFriends();
    return subscribeUpdates((topic) => {
      if (topic === 'friends') {
        void loadLocalFriends();
      }
    });
  }, [useRealtime, authUser, ensureRtUsersLoaded, loadLocalFriends, onIncomingCountChange]);

  // Modal focus & Escape close
  useEffect(() => {
    if (!showAddModal) return;
    const timer = window.setTimeout(() => {
      searchInputRef.current?.focus();
    }, 50);
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setShowAddModal(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [showAddModal]);

  // Real-time registered user directory search (debounced, NO fake users)
  useEffect(() => {
    if (!showAddModal || !useRealtime || !authUser) return;
    let active = true;
    const timer = window.setTimeout(() => {
      setRtSearching(true);
      setModalError(null);
      void searchRealtimeUsers(searchQuery, authUser.uid)
        .then((results) => {
          if (!active) return;
          setRtSearchResults(results);
          const mapPatch: Record<string, RealtimeUserProfile> = {};
          for (const u of results) mapPatch[u.uid] = u;
          if (Object.keys(mapPatch).length > 0) {
            setRtUsersById((prev) => ({ ...prev, ...mapPatch }));
          }
        })
        .catch((err) => {
          if (!active) return;
          setModalError(friendlyRealtimeError(err));
          setRtSearchResults([]);
        })
        .finally(() => {
          if (active) setRtSearching(false);
        });
    }, 180);

    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [showAddModal, searchQuery, useRealtime, authUser]);

  // Local directory lookup maps
  const localFriendshipByPeerId = useMemo(() => {
    const map = new Map<string, LocalFriendEntry['friendship']>();
    for (const entry of entries) {
      map.set(entry.friendship.peerProfileId, entry.friendship);
    }
    return map;
  }, [entries]);

  const localMatchingProfiles = useMemo(() => {
    const normalized = searchQuery.trim().toLowerCase().replace(/^@+/, '');
    if (!normalized) return directoryProfiles;
    return directoryProfiles.filter(
      (p) =>
        p.displayName.toLowerCase().includes(normalized) ||
        p.username.toLowerCase().includes(normalized),
    );
  }, [directoryProfiles, searchQuery]);

  // Realtime status lookup sets
  const rtFriendSet = useMemo(() => new Set(rtFriends.map((f) => f.friendUid)), [rtFriends]);
  const rtSentSet = useMemo(() => new Set(rtSent.map((r) => r.toUid)), [rtSent]);
  const rtIncomingSet = useMemo(() => new Set(rtIncoming.map((r) => r.fromUid)), [rtIncoming]);

  const openAddModal = () => {
    setModalError(null);
    setShowManualForm(false);
    setShowAddModal(true);
  };

  const closeAddModal = () => {
    setShowAddModal(false);
    setModalError(null);
    setShowManualForm(false);
  };

  // Realtime handlers
  const handleRtAccept = async (fromUid: string) => {
    if (!authUser) return;
    setBusyId(fromUid);
    setError(null);
    try {
      await acceptRealtimeFriendRequest(authUser.uid, fromUid);
    } catch (err) {
      setError(friendlyRealtimeError(err));
    } finally {
      setBusyId(null);
    }
  };

  const handleRtReject = async (fromUid: string) => {
    if (!authUser) return;
    setBusyId(fromUid);
    setError(null);
    try {
      await rejectRealtimeFriendRequest(authUser.uid, fromUid);
    } catch (err) {
      setError(friendlyRealtimeError(err));
    } finally {
      setBusyId(null);
    }
  };

  const handleRtCancelSent = async (toUid: string) => {
    if (!authUser) return;
    setBusyId(toUid);
    setError(null);
    try {
      await cancelRealtimeFriendRequest(authUser.uid, toUid);
    } catch (err) {
      setError(friendlyRealtimeError(err));
    } finally {
      setBusyId(null);
    }
  };

  const handleRtRemoveFriend = async (friendUid: string) => {
    if (!authUser) return;
    setBusyId(friendUid);
    setError(null);
    try {
      await removeRealtimeFriend(authUser.uid, friendUid);
    } catch (err) {
      setError(friendlyRealtimeError(err));
    } finally {
      setBusyId(null);
    }
  };

  const handleRtSendRequest = async (toUid: string) => {
    if (!authUser || requestBusyId === toUid) return;
    if (rtFriendSet.has(toUid) || rtSentSet.has(toUid) || rtIncomingSet.has(toUid)) return;
    setRequestBusyId(toUid);
    setModalError(null);
    try {
      await sendRealtimeFriendRequest(authUser.uid, toUid);
    } catch (err) {
      setModalError(friendlyRealtimeError(err));
    } finally {
      setRequestBusyId(null);
    }
  };

  // Local handlers
  const handleLocalStatus = async (friendshipId: string, status: 'accepted' | 'declined') => {
    setBusyId(friendshipId);
    setError(null);
    try {
      await updateFriendshipStatus(friendshipId, status);
      await loadLocalFriends();
    } catch (err) {
      setError(extractErrorMessage(err));
    } finally {
      setBusyId(null);
    }
  };

  const handleLocalRemove = async (friendshipId: string) => {
    setBusyId(friendshipId);
    setError(null);
    try {
      await removeFriendship(friendshipId);
      await loadLocalFriends();
    } catch (err) {
      setError(extractErrorMessage(err));
    } finally {
      setBusyId(null);
    }
  };

  const handleLocalSendRequest = async (peerProfileId: string) => {
    if (requestBusyId === peerProfileId) return;
    const existing = localFriendshipByPeerId.get(peerProfileId);
    if (
      existing &&
      (existing.status === 'pending_out' ||
        existing.status === 'pending_in' ||
        existing.status === 'accepted')
    ) {
      return;
    }

    setRequestBusyId(peerProfileId);
    setModalError(null);
    try {
      await sendFriendRequest(peerProfileId);
      await loadLocalFriends();
    } catch (err) {
      setModalError(extractErrorMessage(err));
    } finally {
      setRequestBusyId(null);
    }
  };

  const handleLocalCancelSent = async (friendshipId: string) => {
    setBusyId(friendshipId);
    setError(null);
    try {
      await updateFriendshipStatus(friendshipId, 'declined');
      await loadLocalFriends();
    } catch (err) {
      setError(extractErrorMessage(err));
    } finally {
      setBusyId(null);
    }
  };

  const handleLocalCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = localFriendSchema.safeParse({ displayName, username, bio });
    if (!parsed.success) {
      setModalError(parsed.error.issues[0]?.message || 'Check the details and try again.');
      return;
    }

    setAdding(true);
    setModalError(null);
    try {
      await addLocalFriendEntry({
        displayName: parsed.data.displayName,
        username: parsed.data.username,
        bio: parsed.data.bio,
        status: addKind,
      });
      setDisplayName('');
      setUsername('');
      setBio('');
      setShowManualForm(false);
      await loadLocalFriends();
    } catch (err) {
      setModalError(extractErrorMessage(err));
    } finally {
      setAdding(false);
    }
  };

  const localIncoming = entries.filter((e) => e.friendship.status === 'pending_in');
  const localSent = entries.filter((e) => e.friendship.status === 'pending_out');
  const localAccepted = entries.filter((e) => e.friendship.status === 'accepted');

  const incomingCountDisplay = useRealtime ? rtIncoming.length : localIncoming.length;
  const acceptedCountDisplay = useRealtime ? rtFriends.length : localAccepted.length;

  return (
    <div className="min-h-full">
      {/* Sticky Header */}
      <div className="sticky top-13 lg:top-0 z-20 h-13 px-4 sm:px-5 border-b border-neutral-900 bg-black/95 backdrop-blur-md flex items-center justify-between gap-3">
        <h1 className="text-base font-semibold text-white">Friend</h1>
        <button
          type="button"
          onClick={openAddModal}
          className="min-h-[36px] inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-white text-black rounded-lg hover:bg-neutral-200 transition-colors whitespace-nowrap shrink-0"
        >
          <Plus className="w-3.5 h-3.5" />
          <span>Add</span>
        </button>
      </div>

      <div className="px-4 py-4 sm:px-5 space-y-6">
        {error && (
          <div
            role="alert"
            className="border border-rose-500/40 bg-rose-950/30 rounded-xl px-4 py-3 text-xs text-rose-200"
          >
            {error}
          </div>
        )}

        {loading ? (
          <div className="py-12 flex items-center justify-center gap-2 text-sm text-neutral-500">
            <Loader2 className="w-4 h-4 animate-spin" />
            Loading…
          </div>
        ) : (
          <>
            {/* Friend Requests */}
            <section className="space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-semibold text-white flex items-center gap-2">
                  <UserPlus className="w-4 h-4 text-neutral-400" />
                  <span>Friend Requests</span>
                </h2>
                <span className="text-xs text-neutral-500 tabular-nums">
                  {incomingCountDisplay}
                </span>
              </div>

              {incomingCountDisplay === 0 ? (
                <div className="rounded-xl border border-neutral-900 bg-neutral-950/60 px-4 py-6 text-center text-xs text-neutral-500">
                  No pending friend requests.
                </div>
              ) : useRealtime ? (
                <div className="divide-y divide-neutral-900 border border-neutral-900 rounded-xl overflow-hidden bg-neutral-950">
                  {rtIncoming.map((req) => {
                    const user = rtUsersById[req.fromUid];
                    const name = user?.displayName || 'Member';
                    const uname = user?.username || req.fromUid.slice(0, 8);
                    const isBusy = busyId === req.fromUid;
                    return (
                      <div
                        key={req.fromUid}
                        className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                      >
                        <button
                          type="button"
                          onClick={() => onOpenProfile(req.fromUid)}
                          className="flex items-center gap-3 min-w-0 flex-1 text-left group"
                        >
                          <Avatar
                            userId={req.fromUid}
                            remoteUrl={user?.photoURL || null}
                            name={name}
                            size="md"
                          />
                          <div className="min-w-0">
                            <div className="text-sm font-semibold text-white truncate group-hover:underline">
                              {name}
                            </div>
                            <div className="text-xs text-neutral-500 truncate">@{uname}</div>
                            {user?.bio && user.profileVisibility !== 'private' && (
                              <p className="text-xs text-neutral-400 truncate mt-0.5">{user.bio}</p>
                            )}
                          </div>
                        </button>

                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleRtAccept(req.fromUid)}
                            className="min-h-[40px] flex-1 sm:flex-initial inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-semibold bg-white text-black rounded-lg hover:bg-neutral-200 disabled:opacity-50 transition-colors"
                          >
                            <Check className="w-3.5 h-3.5" />
                            <span>Accept</span>
                          </button>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleRtReject(req.fromUid)}
                            className="min-h-[40px] flex-1 sm:flex-initial inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-medium border border-neutral-800 text-neutral-300 rounded-lg hover:bg-neutral-900 disabled:opacity-50 transition-colors"
                          >
                            <X className="w-3.5 h-3.5" />
                            <span>Reject</span>
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="divide-y divide-neutral-900 border border-neutral-900 rounded-xl overflow-hidden bg-neutral-950">
                  {localIncoming.map(({ friendship, profile }) => {
                    const isBusy = busyId === friendship.id;
                    return (
                      <div
                        key={friendship.id}
                        className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                      >
                        <button
                          type="button"
                          onClick={() => onOpenProfile(profile.id)}
                          className="flex items-center gap-3 min-w-0 text-left flex-1"
                        >
                          <Avatar
                            mediaId={profile.avatarMediaId}
                            remoteUrl={profile.avatarRemoteUrl}
                            name={profile.displayName}
                            size="md"
                          />
                          <div className="min-w-0">
                            <div className="text-sm font-semibold text-white truncate">
                              {profile.displayName}
                            </div>
                            <div className="text-xs text-neutral-500 truncate">
                              @{profile.username}
                            </div>
                            {profile.bio && (
                              <p className="text-xs text-neutral-400 truncate mt-0.5">
                                {profile.bio}
                              </p>
                            )}
                          </div>
                        </button>

                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleLocalStatus(friendship.id, 'accepted')}
                            className="min-h-[40px] flex-1 sm:flex-initial inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-semibold bg-white text-black rounded-lg hover:bg-neutral-200 disabled:opacity-50 transition-colors"
                          >
                            <Check className="w-3.5 h-3.5" />
                            <span>Accept</span>
                          </button>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleLocalStatus(friendship.id, 'declined')}
                            className="min-h-[40px] flex-1 sm:flex-initial inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-medium border border-neutral-800 text-neutral-300 rounded-lg hover:bg-neutral-900 disabled:opacity-50 transition-colors"
                          >
                            <X className="w-3.5 h-3.5" />
                            <span>Reject</span>
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {/* Sent Requests */}
              {useRealtime
                ? rtSent.length > 0 && (
                    <div className="pt-2 space-y-2">
                      <div className="flex items-center justify-between">
                        <h3 className="text-xs font-medium text-neutral-400">Sent Requests</h3>
                        <span className="text-xs text-neutral-600 tabular-nums">
                          {rtSent.length}
                        </span>
                      </div>
                      <div className="divide-y divide-neutral-900 border border-neutral-900 rounded-xl overflow-hidden bg-neutral-950">
                        {rtSent.map((req) => {
                          const user = rtUsersById[req.toUid];
                          const name = user?.displayName || 'Member';
                          const uname = user?.username || req.toUid.slice(0, 8);
                          const isBusy = busyId === req.toUid;
                          return (
                            <div
                              key={req.toUid}
                              className="p-3.5 flex items-center justify-between gap-3"
                            >
                              <button
                                type="button"
                                onClick={() => onOpenProfile(req.toUid)}
                                className="flex items-center gap-3 min-w-0 flex-1 text-left group"
                              >
                                <Avatar
                                  userId={req.toUid}
                                  remoteUrl={user?.photoURL || null}
                                  name={name}
                                  size="sm"
                                />
                                <div className="min-w-0">
                                  <div className="text-sm font-medium text-white truncate group-hover:underline">
                                    {name}
                                  </div>
                                  <div className="text-xs text-neutral-500 truncate">@{uname}</div>
                                </div>
                              </button>

                              <div className="flex items-center gap-2 shrink-0">
                                <span className="min-h-[34px] inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-neutral-400 border border-neutral-800 rounded-lg bg-black">
                                  <Clock className="w-3 h-3" />
                                  <span>Pending</span>
                                </span>
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => void handleRtCancelSent(req.toUid)}
                                  className="min-h-[34px] px-2.5 py-1.5 text-xs text-neutral-400 border border-neutral-800 rounded-lg hover:text-white hover:bg-neutral-900 disabled:opacity-50 transition-colors"
                                >
                                  Cancel
                                </button>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )
                : localSent.length > 0 && (
                    <div className="pt-2 space-y-2">
                      <div className="flex items-center justify-between">
                        <h3 className="text-xs font-medium text-neutral-400">Sent Requests</h3>
                        <span className="text-xs text-neutral-600 tabular-nums">
                          {localSent.length}
                        </span>
                      </div>
                      <div className="divide-y divide-neutral-900 border border-neutral-900 rounded-xl overflow-hidden bg-neutral-950">
                        {localSent.map(({ friendship, profile }) => {
                          const isBusy = busyId === friendship.id;
                          return (
                            <div
                              key={friendship.id}
                              className="p-3.5 flex items-center justify-between gap-3"
                            >
                              <button
                                type="button"
                                onClick={() => onOpenProfile(profile.id)}
                                className="flex items-center gap-3 min-w-0 text-left flex-1"
                              >
                                <Avatar
                                  mediaId={profile.avatarMediaId}
                                  remoteUrl={profile.avatarRemoteUrl}
                                  name={profile.displayName}
                                  size="sm"
                                />
                                <div className="min-w-0">
                                  <div className="text-sm font-medium text-white truncate">
                                    {profile.displayName}
                                  </div>
                                  <div className="text-xs text-neutral-500 truncate">
                                    @{profile.username}
                                  </div>
                                </div>
                              </button>

                              <div className="flex items-center gap-2 shrink-0">
                                <span className="min-h-[34px] inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-neutral-400 border border-neutral-800 rounded-lg bg-black">
                                  <Clock className="w-3 h-3" />
                                  <span>Pending</span>
                                </span>
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => void handleLocalCancelSent(friendship.id)}
                                  className="min-h-[34px] px-2.5 py-1.5 text-xs text-neutral-400 border border-neutral-800 rounded-lg hover:text-white hover:bg-neutral-900 disabled:opacity-50 transition-colors"
                                >
                                  Cancel
                                </button>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}
            </section>

            {/* Your Friends */}
            <section className="space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-semibold text-white flex items-center gap-2">
                  <UserCheck className="w-4 h-4 text-neutral-400" />
                  <span>Your Friends</span>
                </h2>
                <span className="text-xs text-neutral-500 tabular-nums">
                  {acceptedCountDisplay}
                </span>
              </div>

              {acceptedCountDisplay === 0 ? (
                <div className="rounded-xl border border-neutral-900 bg-neutral-950/60 px-4 py-8 text-center space-y-1.5">
                  <Users className="w-5 h-5 text-neutral-600 mx-auto" />
                  <p className="text-xs text-neutral-400">No friends yet.</p>
                </div>
              ) : useRealtime ? (
                <div className="divide-y divide-neutral-900 border border-neutral-900 rounded-xl overflow-hidden bg-neutral-950">
                  {rtFriends.map((fr) => {
                    const user = rtUsersById[fr.friendUid];
                    const name = user?.displayName || 'Member';
                    const uname = user?.username || fr.friendUid.slice(0, 8);
                    const isBusy = busyId === fr.friendUid;
                    return (
                      <div
                        key={fr.friendUid}
                        className="p-4 flex items-center justify-between gap-3"
                      >
                        <button
                          type="button"
                          onClick={() => onOpenProfile(fr.friendUid)}
                          className="flex items-center gap-3 min-w-0 flex-1 text-left group"
                        >
                          <Avatar
                            userId={fr.friendUid}
                            remoteUrl={user?.photoURL || null}
                            name={name}
                            size="md"
                          />
                          <div className="min-w-0">
                            <div className="text-sm font-semibold text-white truncate group-hover:underline">
                              {name}
                            </div>
                            <div className="text-xs text-neutral-500 truncate">@{uname}</div>
                            {user?.bio && (
                              <p className="text-xs text-neutral-400 truncate mt-0.5">{user.bio}</p>
                            )}
                          </div>
                        </button>

                        <div className="flex items-center gap-2 shrink-0">
                          {onMessagePeer && (
                            <button
                              type="button"
                              onClick={() => onMessagePeer(fr.friendUid)}
                              className="min-h-[40px] inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-white text-black rounded-lg hover:bg-neutral-200 transition-colors"
                            >
                              <MessageCircle className="w-3.5 h-3.5" />
                              <span>Message</span>
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleRtRemoveFriend(fr.friendUid)}
                            aria-label={`Remove ${name}`}
                            className="min-h-[40px] inline-flex items-center gap-1.5 px-3 py-2 text-xs text-neutral-400 border border-neutral-800 rounded-lg hover:text-rose-400 hover:border-rose-500/40 disabled:opacity-50 transition-colors"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            <span>Remove</span>
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="divide-y divide-neutral-900 border border-neutral-900 rounded-xl overflow-hidden bg-neutral-950">
                  {localAccepted.map(({ friendship, profile }) => {
                    const isBusy = busyId === friendship.id;
                    return (
                      <div
                        key={friendship.id}
                        className="p-4 flex items-center justify-between gap-3"
                      >
                        <button
                          type="button"
                          onClick={() => onOpenProfile(profile.id)}
                          className="flex items-center gap-3 min-w-0 text-left flex-1"
                        >
                          <Avatar
                            mediaId={profile.avatarMediaId}
                            remoteUrl={profile.avatarRemoteUrl}
                            name={profile.displayName}
                            size="md"
                          />
                          <div className="min-w-0">
                            <div className="text-sm font-semibold text-white truncate">
                              {profile.displayName}
                            </div>
                            <div className="text-xs text-neutral-500 truncate">
                              @{profile.username}
                            </div>
                            {profile.bio && (
                              <p className="text-xs text-neutral-400 truncate mt-0.5">
                                {profile.bio}
                              </p>
                            )}
                          </div>
                        </button>

                        <div className="flex items-center gap-2 shrink-0">
                          {onMessagePeer && (
                            <button
                              type="button"
                              onClick={() => onMessagePeer(profile.id)}
                              className="min-h-[40px] inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-white text-black rounded-lg hover:bg-neutral-200 transition-colors"
                            >
                              <MessageCircle className="w-3.5 h-3.5" />
                              <span>Message</span>
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleLocalRemove(friendship.id)}
                            aria-label={`Remove ${profile.displayName}`}
                            className="min-h-[40px] inline-flex items-center gap-1.5 px-3 py-2 text-xs text-neutral-400 border border-neutral-800 rounded-lg hover:text-rose-400 hover:border-rose-500/40 disabled:opacity-50 transition-colors"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            <span>Remove</span>
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          </>
        )}
      </div>

      {/* Add Friends Search Modal */}
      {showAddModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="add-friends-title"
          className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={closeAddModal}
        >
          <div
            className="w-full max-h-[88vh] sm:max-h-[80vh] sm:max-w-lg bg-neutral-950 border-t sm:border border-neutral-800 rounded-t-2xl sm:rounded-2xl flex flex-col overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Modal Header */}
            <div className="px-4 py-3.5 border-b border-neutral-900 flex items-center justify-between gap-3 shrink-0">
              <h2 id="add-friends-title" className="text-sm font-semibold text-white">
                Add Friends
              </h2>
              <button
                type="button"
                onClick={closeAddModal}
                aria-label="Close Add Friends"
                className="p-2 -mr-1 text-neutral-400 hover:text-white rounded-lg transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Search Input */}
            <div className="p-4 border-b border-neutral-900 space-y-2.5 shrink-0">
              <div className="relative">
                <Search className="w-4 h-4 text-neutral-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  ref={searchInputRef}
                  type="text"
                  value={searchQuery}
                  onChange={(e) => {
                    setSearchQuery(e.target.value);
                    setModalError(null);
                  }}
                  placeholder="Search by name or username..."
                  aria-label="Search by name or username"
                  className="w-full min-h-[44px] bg-black border border-neutral-800 rounded-xl pl-10 pr-10 text-sm text-white placeholder:text-neutral-500 focus:outline-none focus:border-neutral-600 transition-colors"
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => {
                      setSearchQuery('');
                      setModalError(null);
                      searchInputRef.current?.focus();
                    }}
                    aria-label="Clear search"
                    className="absolute right-2 top-1/2 -translate-y-1/2 p-1.5 text-neutral-400 hover:text-white rounded-lg transition-colors"
                  >
                    <X className="w-4 h-4" />
                  </button>
                )}
              </div>

              {!useRealtime && (
                <p className="text-[11px] text-neutral-500 leading-relaxed">
                  Sign in to search registered users and send real-time friend requests.
                </p>
              )}

              {modalError && (
                <div
                  role="alert"
                  className="border border-rose-500/40 bg-rose-950/30 rounded-lg px-3 py-2 text-xs text-rose-200"
                >
                  {modalError}
                </div>
              )}
            </div>

            {/* Results */}
            <div className="flex-1 overflow-y-auto">
              {useRealtime ? (
                rtSearching ? (
                  <div className="py-12 flex items-center justify-center gap-2 text-xs text-neutral-500">
                    <Loader2 className="w-4 h-4 animate-spin" />
                    Searching…
                  </div>
                ) : rtSearchResults.length === 0 ? (
                  <div className="py-12 px-4 text-center space-y-2.5">
                    <Search className="w-5 h-5 text-neutral-600 mx-auto" />
                    <p className="text-xs text-neutral-400">
                      {searchQuery.trim()
                        ? `No matching users found for "${searchQuery.trim()}".`
                        : 'No other registered users found yet.'}
                    </p>
                    {searchQuery.trim() && (
                      <button
                        type="button"
                        onClick={() => {
                          setSearchQuery('');
                          searchInputRef.current?.focus();
                        }}
                        className="min-h-[36px] px-3.5 py-1.5 text-xs font-medium border border-neutral-800 text-neutral-200 rounded-lg hover:bg-neutral-900 transition-colors"
                      >
                        Clear search
                      </button>
                    )}
                  </div>
                ) : (
                  <div className="divide-y divide-neutral-900">
                    {rtSearchResults.map((user) => {
                      const isFriend = rtFriendSet.has(user.uid);
                      const isPendingOut = rtSentSet.has(user.uid);
                      const isPendingIn = rtIncomingSet.has(user.uid);
                      const isSending = requestBusyId === user.uid;

                      return (
                        <div
                          key={user.uid}
                          className="px-4 py-3.5 flex items-center justify-between gap-3"
                        >
                          <button
                            type="button"
                            onClick={() => {
                              closeAddModal();
                              onOpenProfile(user.uid);
                            }}
                            className="flex items-center gap-3 min-w-0 flex-1 text-left group"
                          >
                            <Avatar
                              userId={user.uid}
                              remoteUrl={user.photoURL || null}
                              name={user.displayName}
                              size="md"
                            />
                            <div className="min-w-0">
                              <div className="text-sm font-semibold text-white truncate group-hover:underline">
                                {user.displayName}
                              </div>
                              <div className="text-xs text-neutral-500 truncate">
                                @{user.username}
                              </div>
                            </div>
                          </button>

                          <div className="shrink-0">
                            {isFriend ? (
                              <span className="min-h-[38px] inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-neutral-400 border border-neutral-800 rounded-lg bg-black">
                                <UserCheck className="w-3.5 h-3.5" />
                                <span>Friends</span>
                              </span>
                            ) : isPendingOut ? (
                              <button
                                type="button"
                                disabled
                                className="min-h-[38px] inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-neutral-300 border border-neutral-800 rounded-lg bg-black cursor-default"
                              >
                                <Clock className="w-3.5 h-3.5" />
                                <span>Pending</span>
                              </button>
                            ) : isPendingIn ? (
                              <button
                                type="button"
                                onClick={closeAddModal}
                                className="min-h-[38px] inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-neutral-200 border border-neutral-700 rounded-lg hover:bg-neutral-900 transition-colors"
                              >
                                <Clock className="w-3.5 h-3.5" />
                                <span>Requested</span>
                              </button>
                            ) : user.allowFriendRequests === false ? (
                              <span className="min-h-[38px] inline-flex items-center gap-1.5 px-3 py-2 text-xs text-neutral-500 border border-neutral-800 rounded-lg bg-black">
                                <span>Requests off</span>
                              </span>
                            ) : (
                              <button
                                type="button"
                                disabled={isSending}
                                onClick={() => void handleRtSendRequest(user.uid)}
                                className="min-h-[38px] inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-white text-black rounded-lg hover:bg-neutral-200 disabled:opacity-60 transition-colors"
                              >
                                {isSending ? (
                                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                ) : (
                                  <UserPlus className="w-3.5 h-3.5" />
                                )}
                                <span>Add Friend</span>
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )
              ) : (
                <>
                  {localMatchingProfiles.length === 0 ? (
                    <div className="py-12 px-4 text-center space-y-2.5">
                      <Search className="w-5 h-5 text-neutral-600 mx-auto" />
                      <p className="text-xs text-neutral-400">
                        {searchQuery.trim()
                          ? `No matching profiles found for "${searchQuery.trim()}".`
                          : 'No profiles available on this device yet.'}
                      </p>
                      {searchQuery.trim() && (
                        <button
                          type="button"
                          onClick={() => {
                            setSearchQuery('');
                            searchInputRef.current?.focus();
                          }}
                          className="min-h-[36px] px-3.5 py-1.5 text-xs font-medium border border-neutral-800 text-neutral-200 rounded-lg hover:bg-neutral-900 transition-colors"
                        >
                          Clear search
                        </button>
                      )}
                    </div>
                  ) : (
                    <div className="divide-y divide-neutral-900">
                      {localMatchingProfiles.map((profile) => {
                        const existing = localFriendshipByPeerId.get(profile.id);
                        const status = existing?.status;
                        const isSending = requestBusyId === profile.id;

                        return (
                          <div
                            key={profile.id}
                            className="px-4 py-3.5 flex items-center justify-between gap-3"
                          >
                            <button
                              type="button"
                              onClick={() => {
                                closeAddModal();
                                onOpenProfile(profile.id);
                              }}
                              className="flex items-center gap-3 min-w-0 text-left flex-1"
                            >
                              <Avatar
                                mediaId={profile.avatarMediaId}
                                remoteUrl={profile.avatarRemoteUrl}
                                name={profile.displayName}
                                size="md"
                              />
                              <div className="min-w-0">
                                <div className="text-sm font-semibold text-white truncate">
                                  {profile.displayName}
                                </div>
                                <div className="text-xs text-neutral-500 truncate">
                                  @{profile.username}
                                </div>
                              </div>
                            </button>

                            <div className="shrink-0">
                              {status === 'accepted' ? (
                                <span className="min-h-[38px] inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-neutral-400 border border-neutral-800 rounded-lg bg-black">
                                  <UserCheck className="w-3.5 h-3.5" />
                                  <span>Friends</span>
                                </span>
                              ) : status === 'pending_out' ? (
                                <button
                                  type="button"
                                  disabled
                                  className="min-h-[38px] inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-neutral-300 border border-neutral-800 rounded-lg bg-black cursor-default"
                                >
                                  <Clock className="w-3.5 h-3.5" />
                                  <span>Pending</span>
                                </button>
                              ) : status === 'pending_in' ? (
                                <button
                                  type="button"
                                  onClick={closeAddModal}
                                  className="min-h-[38px] inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-neutral-200 border border-neutral-700 rounded-lg hover:bg-neutral-900 transition-colors"
                                >
                                  <Clock className="w-3.5 h-3.5" />
                                  <span>Requested</span>
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  disabled={isSending}
                                  onClick={() => void handleLocalSendRequest(profile.id)}
                                  className="min-h-[38px] inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-white text-black rounded-lg hover:bg-neutral-200 disabled:opacity-60 transition-colors"
                                >
                                  {isSending ? (
                                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                  ) : (
                                    <UserPlus className="w-3.5 h-3.5" />
                                  )}
                                  <span>Add Friend</span>
                                </button>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {/* Optional manual entry when signed out */}
                  <div className="border-t border-neutral-900 px-4 py-3">
                    <button
                      type="button"
                      onClick={() => {
                        setModalError(null);
                        setShowManualForm((v) => !v);
                      }}
                      className="text-xs text-neutral-400 hover:text-white transition-colors"
                    >
                      {showManualForm ? 'Hide manual entry' : 'Add a profile manually'}
                    </button>

                    {showManualForm && (
                      <form onSubmit={(e) => void handleLocalCreate(e)} className="pt-3 space-y-3">
                        <div className="grid sm:grid-cols-2 gap-3">
                          <label className="space-y-1 text-xs text-neutral-400">
                            <span>Name</span>
                            <input
                              type="text"
                              value={displayName}
                              onChange={(e) =>
                                setDisplayName(e.target.value.slice(0, MAX_DISPLAY_NAME_LEN))
                              }
                              placeholder="Jordan Lee"
                              className="w-full min-h-[40px] bg-black border border-neutral-800 rounded-lg px-3 text-sm text-white placeholder:text-neutral-600 focus:outline-none focus:border-neutral-600"
                            />
                          </label>

                          <label className="space-y-1 text-xs text-neutral-400">
                            <span>Username</span>
                            <input
                              type="text"
                              value={username}
                              onChange={(e) =>
                                setUsername(
                                  e.target.value
                                    .toLowerCase()
                                    .replace(/[^a-z0-9_]/g, '')
                                    .slice(0, MAX_USERNAME_LEN),
                                )
                              }
                              placeholder="jordan_lee"
                              className="w-full min-h-[40px] bg-black border border-neutral-800 rounded-lg px-3 text-sm text-white placeholder:text-neutral-600 focus:outline-none focus:border-neutral-600"
                            />
                          </label>
                        </div>

                        <label className="block space-y-1 text-xs text-neutral-400">
                          <span>Bio (optional)</span>
                          <input
                            type="text"
                            value={bio}
                            onChange={(e) => setBio(e.target.value.slice(0, MAX_BIO_LEN))}
                            placeholder="Short note"
                            className="w-full min-h-[40px] bg-black border border-neutral-800 rounded-lg px-3 text-sm text-white placeholder:text-neutral-600 focus:outline-none focus:border-neutral-600"
                          />
                        </label>

                        <div className="flex flex-wrap items-center gap-2 pt-1">
                          <button
                            type="button"
                            onClick={() => setAddKind('pending_in')}
                            className={`min-h-[36px] px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors ${
                              addKind === 'pending_in'
                                ? 'border-white bg-white text-black'
                                : 'border-neutral-800 text-neutral-400 hover:text-white'
                            }`}
                          >
                            Friend Request
                          </button>
                          <button
                            type="button"
                            onClick={() => setAddKind('accepted')}
                            className={`min-h-[36px] px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors ${
                              addKind === 'accepted'
                                ? 'border-white bg-white text-black'
                                : 'border-neutral-800 text-neutral-400 hover:text-white'
                            }`}
                          >
                            Your Friends
                          </button>
                        </div>

                        <div className="flex justify-end gap-2 pt-1">
                          <button
                            type="button"
                            onClick={() => setShowManualForm(false)}
                            className="min-h-[38px] px-3.5 py-1.5 text-xs text-neutral-300 border border-neutral-800 rounded-lg hover:bg-neutral-900"
                          >
                            Cancel
                          </button>
                          <button
                            type="submit"
                            disabled={adding}
                            className="min-h-[38px] px-3.5 py-1.5 text-xs font-semibold bg-white text-black rounded-lg hover:bg-neutral-200 disabled:opacity-50"
                          >
                            {adding ? 'Saving…' : 'Save'}
                          </button>
                        </div>
                      </form>
                    )}
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
