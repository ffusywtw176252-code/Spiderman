import React, { useEffect, useRef, useState } from 'react';
import {
  Camera,
  Check,
  CheckCircle2,
  Download,
  KeyRound,
  Loader2,
  LogOut,
  RefreshCw,
  Shield,
  Smartphone,
  Trash2,
  User as UserIcon,
} from 'lucide-react';
import defaultCoverImg from '../assets/images/spiderman_default_cover_1797947432025.jpg';
import { Avatar } from './Avatar.tsx';
import { CachedImage } from './CachedImage.tsx';
import { RealInstallModal } from './RealInstallModal.tsx';
import { useLocalApp } from '../contexts/LocalAppContext.tsx';
import { usePWA } from '../contexts/PWAContext.tsx';
import { saveMediaBlob } from '../lib/localDb.ts';
import type { ProfileVisibility } from '../lib/types.ts';
import {
  MAX_BIO_LEN,
  MAX_DISPLAY_NAME_LEN,
  MAX_LOCATION_LEN,
  MAX_USERNAME_LEN,
  profileEditSchema,
  validateImageFile,
} from '../lib/validation.ts';
import { extractErrorMessage } from '../lib/utils.ts';

export const SettingsView: React.FC = () => {
  const {
    profile,
    settings,
    authUser,
    isAuthConfigured,
    authBusy,
    authError,
    signInWithGoogle,
    signOut,
    clearAuthError,
    saveProfile,
    saveSettings,
    resetAllLocalData,
  } = useLocalApp();

  const {
    currentVersion,
    latestVersion,
    isInstalled,
    updateAvailable,
    updating,
    checkingUpdate,
    updateCheckMessage,
    apkRelease,
    apkAvailable,
    apkUpdateAvailable,
    checkForUpdates,
    applyUpdate,
  } = usePWA();

  const [displayName, setDisplayName] = useState(profile?.displayName || '');
  const [username, setUsername] = useState(profile?.username || '');
  const [bio, setBio] = useState(profile?.bio || '');
  const [location, setLocation] = useState(profile?.location || '');

  const [avatarFile, setAvatarFile] = useState<File | null>(null);
  const [avatarPreview, setAvatarPreview] = useState('');
  const [coverFile, setCoverFile] = useState<File | null>(null);
  const [coverPreview, setCoverPreview] = useState('');

  const [savingProfile, setSavingProfile] = useState(false);
  const [removingAvatar, setRemovingAvatar] = useState(false);
  const [removingCover, setRemovingCover] = useState(false);
  const [profileSaved, setProfileSaved] = useState(false);
  const [profileNotice, setProfileNotice] = useState<string | null>(null);
  const [profileError, setProfileError] = useState<string | null>(null);

  const [showRealInstall, setShowRealInstall] = useState(false);
  const [showResetConfirm, setShowResetConfirm] = useState(false);
  const [resetBusy, setResetBusy] = useState(false);
  const [resetDone, setResetDone] = useState(false);

  const avatarInputRef = useRef<HTMLInputElement>(null);
  const coverInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!profile) return;
    setDisplayName(profile.displayName);
    setUsername(profile.username);
    setBio(profile.bio);
    setLocation(profile.location);
  }, [profile]);

  useEffect(() => {
    return () => {
      if (avatarPreview) URL.revokeObjectURL(avatarPreview);
      if (coverPreview) URL.revokeObjectURL(coverPreview);
    };
  }, [avatarPreview, coverPreview]);

  if (!profile || !settings) return null;

  const handlePickImage = (e: React.ChangeEvent<HTMLInputElement>, target: 'avatar' | 'cover') => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    const err = validateImageFile(file);
    if (err) {
      setProfileError(err);
      return;
    }

    setProfileError(null);
    setProfileSaved(false);
    setProfileNotice(null);
    const previewUrl = URL.createObjectURL(file);
    if (target === 'avatar') {
      if (avatarPreview) URL.revokeObjectURL(avatarPreview);
      setAvatarFile(file);
      setAvatarPreview(previewUrl);
    } else {
      if (coverPreview) URL.revokeObjectURL(coverPreview);
      setCoverFile(file);
      setCoverPreview(previewUrl);
    }
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = profileEditSchema.safeParse({
      displayName,
      username,
      bio,
      location,
    });
    if (!parsed.success) {
      setProfileError(parsed.error.issues[0]?.message || 'Check your profile details.');
      return;
    }

    setSavingProfile(true);
    setProfileError(null);
    setProfileSaved(false);
    setProfileNotice(null);
    try {
      let nextAvatarId = profile.avatarMediaId;
      let nextCoverId = profile.coverMediaId;

      if (avatarFile) {
        nextAvatarId = await saveMediaBlob(avatarFile, 'avatar');
      }
      if (coverFile) {
        nextCoverId = await saveMediaBlob(coverFile, 'cover');
      }

      await saveProfile({
        displayName: parsed.data.displayName,
        username: parsed.data.username,
        bio: parsed.data.bio,
        location: parsed.data.location,
        avatarMediaId: nextAvatarId,
        coverMediaId: nextCoverId,
      });

      if (avatarPreview) URL.revokeObjectURL(avatarPreview);
      if (coverPreview) URL.revokeObjectURL(coverPreview);
      setAvatarFile(null);
      setAvatarPreview('');
      setCoverFile(null);
      setCoverPreview('');
      setProfileSaved(true);
    } catch (err) {
      setProfileError(extractErrorMessage(err));
    } finally {
      setSavingProfile(false);
    }
  };

  const handleRemovePhoto = async (target: 'avatar' | 'cover') => {
    setProfileError(null);
    setProfileSaved(false);
    setProfileNotice(null);

    if (target === 'avatar') {
      if (avatarPreview) {
        URL.revokeObjectURL(avatarPreview);
        setAvatarFile(null);
        setAvatarPreview('');
        return;
      }
      if (!profile.avatarMediaId) return;
      setRemovingAvatar(true);
      try {
        await saveProfile({ avatarMediaId: null });
        setProfileNotice(
          profile.avatarRemoteUrl
            ? 'Custom profile photo removed.'
            : 'Profile photo removed.',
        );
      } catch (err) {
        setProfileError(extractErrorMessage(err));
      } finally {
        setRemovingAvatar(false);
      }
    } else {
      if (coverPreview) {
        URL.revokeObjectURL(coverPreview);
        setCoverFile(null);
        setCoverPreview('');
        return;
      }
      if (!profile.coverMediaId) return;
      setRemovingCover(true);
      try {
        await saveProfile({ coverMediaId: null });
        setProfileNotice('Cover photo removed.');
      } catch (err) {
        setProfileError(extractErrorMessage(err));
      } finally {
        setRemovingCover(false);
      }
    }
  };

  const handleConfirmReset = async () => {
    setResetBusy(true);
    setResetDone(false);
    try {
      await resetAllLocalData();
      setShowResetConfirm(false);
      setResetDone(true);
    } finally {
      setResetBusy(false);
    }
  };

  return (
    <div className="min-h-full">
      {/* Header */}
      <div className="sticky top-13 lg:top-0 z-20 h-13 px-4 sm:px-5 border-b border-neutral-900 bg-black/95 backdrop-blur-md flex items-center">
        <h1 className="text-base font-semibold text-white">Settings</h1>
      </div>

      <div className="px-4 py-5 sm:px-5 space-y-6 pb-10">
        {/* Edit Profile */}
        <section className="border border-neutral-900 rounded-xl overflow-hidden bg-neutral-950">
          <div className="px-4 py-3 border-b border-neutral-900 flex items-center gap-2">
            <UserIcon className="w-4 h-4 text-neutral-400" />
            <h2 className="text-sm font-semibold text-white">Edit Profile</h2>
          </div>

          <form onSubmit={(e) => void handleSaveProfile(e)} className="space-y-4 pb-4">
            {/* Cover Photo */}
            <div className="relative h-36 sm:h-44 bg-black border-b border-neutral-900">
              {coverPreview ? (
                <img src={coverPreview} alt="Cover preview" className="w-full h-full object-cover" />
              ) : (
                <CachedImage
                  mediaId={profile.coverMediaId}
                  fallbackSrc={defaultCoverImg}
                  alt="Cover photo"
                  className="w-full h-full object-cover opacity-85"
                />
              )}
              <input
                ref={coverInputRef}
                type="file"
                accept="image/jpeg,image/png,image/webp,image/gif"
                className="hidden"
                onChange={(e) => handlePickImage(e, 'cover')}
              />
              <div className="absolute bottom-3 right-3 flex items-center gap-2">
                {(coverPreview || profile.coverMediaId) && (
                  <button
                    type="button"
                    disabled={removingCover}
                    onClick={() => void handleRemovePhoto('cover')}
                    className="min-h-[36px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-black/80 border border-neutral-700 text-xs font-medium text-neutral-200 hover:text-rose-300 hover:border-rose-500/40 disabled:opacity-50 transition-colors"
                  >
                    {removingCover ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Trash2 className="w-3.5 h-3.5" />
                    )}
                    <span>Remove</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => coverInputRef.current?.click()}
                  className="min-h-[36px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-black/80 border border-neutral-700 text-xs font-medium text-white hover:bg-black transition-colors"
                >
                  <Camera className="w-3.5 h-3.5" />
                  <span>Change Cover Photo</span>
                </button>
              </div>
            </div>

            {/* Profile Photo */}
            <div className="px-4 -mt-12 flex items-end justify-between gap-3 flex-wrap">
              <div className="relative">
                <Avatar
                  mediaId={profile.avatarMediaId}
                  remoteUrl={profile.avatarRemoteUrl}
                  previewSrc={avatarPreview || null}
                  name={displayName || profile.displayName}
                  size="xl"
                  className="border-4 border-neutral-950"
                />
                <input
                  ref={avatarInputRef}
                  type="file"
                  accept="image/jpeg,image/png,image/webp,image/gif"
                  className="hidden"
                  onChange={(e) => handlePickImage(e, 'avatar')}
                />
                <button
                  type="button"
                  onClick={() => avatarInputRef.current?.click()}
                  aria-label="Change Profile Photo"
                  className="absolute bottom-0 right-0 w-8 h-8 rounded-full bg-white text-black border-2 border-neutral-950 flex items-center justify-center hover:bg-neutral-200 transition-colors"
                >
                  <Camera className="w-3.5 h-3.5" />
                </button>
              </div>
              <div className="flex items-center gap-2">
                {(avatarPreview || profile.avatarMediaId) && (
                  <button
                    type="button"
                    disabled={removingAvatar}
                    onClick={() => void handleRemovePhoto('avatar')}
                    className="min-h-[36px] inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-neutral-800 rounded-lg text-neutral-300 hover:text-rose-300 hover:border-rose-500/40 disabled:opacity-50 transition-colors"
                  >
                    {removingAvatar ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Trash2 className="w-3.5 h-3.5" />
                    )}
                    <span>Remove</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => avatarInputRef.current?.click()}
                  className="min-h-[36px] px-3 py-1.5 text-xs font-medium border border-neutral-800 rounded-lg text-neutral-200 hover:bg-neutral-900 transition-colors"
                >
                  Change Profile Photo
                </button>
              </div>
            </div>

            {/* Name, Username, Bio, Location */}
            <div className="px-4 space-y-3">
              <div className="grid sm:grid-cols-2 gap-3">
                <label className="space-y-1 text-xs text-neutral-400">
                  <span>Name</span>
                  <input
                    type="text"
                    value={displayName}
                    onChange={(e) => {
                      setDisplayName(e.target.value.slice(0, MAX_DISPLAY_NAME_LEN));
                      setProfileSaved(false);
                    }}
                    className="w-full min-h-[42px] bg-black border border-neutral-800 rounded-lg px-3 text-sm text-white focus:outline-none focus:border-neutral-600"
                  />
                </label>

                <label className="space-y-1 text-xs text-neutral-400">
                  <span>Username</span>
                  <input
                    type="text"
                    value={username}
                    onChange={(e) => {
                      setUsername(
                        e.target.value
                          .toLowerCase()
                          .replace(/[^a-z0-9_]/g, '')
                          .slice(0, MAX_USERNAME_LEN),
                      );
                      setProfileSaved(false);
                    }}
                    className="w-full min-h-[42px] bg-black border border-neutral-800 rounded-lg px-3 text-sm text-white focus:outline-none focus:border-neutral-600"
                  />
                </label>
              </div>

              <label className="block space-y-1 text-xs text-neutral-400">
                <span>Bio</span>
                <textarea
                  rows={3}
                  value={bio}
                  onChange={(e) => {
                    setBio(e.target.value.slice(0, MAX_BIO_LEN));
                    setProfileSaved(false);
                  }}
                  placeholder="Write a short bio…"
                  className="w-full bg-black border border-neutral-800 rounded-lg px-3 py-2 text-sm text-white placeholder:text-neutral-600 focus:outline-none focus:border-neutral-600 resize-none"
                />
              </label>

              <label className="block space-y-1 text-xs text-neutral-400">
                <span>Location (optional)</span>
                <input
                  type="text"
                  value={location}
                  onChange={(e) => {
                    setLocation(e.target.value.slice(0, MAX_LOCATION_LEN));
                    setProfileSaved(false);
                  }}
                  placeholder="City"
                  className="w-full min-h-[42px] bg-black border border-neutral-800 rounded-lg px-3 text-sm text-white placeholder:text-neutral-600 focus:outline-none focus:border-neutral-600"
                />
              </label>

              {profileError && (
                <p role="alert" className="text-xs text-rose-300 bg-rose-950/30 border border-rose-500/30 rounded-lg px-3 py-2">
                  {profileError}
                </p>
              )}

              {profileSaved && (
                <p className="text-xs text-emerald-300 flex items-center gap-1.5">
                  <Check className="w-3.5 h-3.5" />
                  Profile updated.
                </p>
              )}

              {!profileSaved && profileNotice && (
                <p className="text-xs text-emerald-300 flex items-center gap-1.5">
                  <Check className="w-3.5 h-3.5" />
                  {profileNotice}
                </p>
              )}

              <div className="pt-1">
                <button
                  type="submit"
                  disabled={savingProfile}
                  className="min-h-[42px] inline-flex items-center justify-center gap-2 px-5 py-2 text-xs font-semibold bg-white text-black rounded-lg hover:bg-neutral-200 disabled:opacity-50 transition-colors"
                >
                  {savingProfile ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      <span>Saving…</span>
                    </>
                  ) : (
                    <span>Save Profile</span>
                  )}
                </button>
              </div>
            </div>
          </form>
        </section>

        {/* Privacy Settings */}
        <section className="border border-neutral-900 rounded-xl overflow-hidden bg-neutral-950">
          <div className="px-4 py-3 border-b border-neutral-900 flex items-center gap-2">
            <Shield className="w-4 h-4 text-neutral-400" />
            <h2 className="text-sm font-semibold text-white">Privacy Settings</h2>
          </div>

          <div className="divide-y divide-neutral-900">
            <div className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <div className="text-sm font-medium text-white">Profile Visibility</div>
                <div className="text-xs text-neutral-500">Choose who can view your profile.</div>
              </div>
              <select
                value={settings.profileVisibility}
                onChange={(e) =>
                  void saveSettings({ profileVisibility: e.target.value as ProfileVisibility })
                }
                className="min-h-[40px] bg-black border border-neutral-800 rounded-lg px-3 text-xs text-white focus:outline-none focus:border-neutral-600"
              >
                <option value="public">Public</option>
                <option value="friends">Friends only</option>
                <option value="private">Private</option>
              </select>
            </div>

            <div className="p-4 flex items-center justify-between gap-3">
              <div>
                <div className="text-sm font-medium text-white">Allow Friend Requests</div>
                <div className="text-xs text-neutral-500">Let others send you friend requests.</div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={settings.allowFriendRequests}
                onClick={() =>
                  void saveSettings({ allowFriendRequests: !settings.allowFriendRequests })
                }
                className={`w-11 h-6 rounded-full transition-colors p-0.5 shrink-0 ${
                  settings.allowFriendRequests ? 'bg-white' : 'bg-neutral-800'
                }`}
              >
                <span
                  className={`block w-5 h-5 rounded-full transition-transform ${
                    settings.allowFriendRequests
                      ? 'translate-x-5 bg-black'
                      : 'translate-x-0 bg-neutral-400'
                  }`}
                />
              </button>
            </div>
          </div>
        </section>

        {/* Account Settings */}
        <section className="border border-neutral-900 rounded-xl overflow-hidden bg-neutral-950">
          <div className="px-4 py-3 border-b border-neutral-900 flex items-center gap-2">
            <KeyRound className="w-4 h-4 text-neutral-400" />
            <h2 className="text-sm font-semibold text-white">Account Settings</h2>
          </div>

          <div className="divide-y divide-neutral-900">
            <div className="p-4 space-y-3">
              {authUser ? (
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <Avatar
                      remoteUrl={authUser.photoURL || null}
                      name={authUser.displayName}
                      size="sm"
                    />
                    <div className="min-w-0">
                      <div className="text-sm font-medium text-white truncate">
                        {authUser.displayName}
                      </div>
                      <div className="text-xs text-neutral-400 truncate">
                        {authUser.email}
                      </div>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => void signOut()}
                    className="min-h-[40px] inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-medium border border-neutral-800 text-neutral-200 rounded-lg hover:bg-neutral-900 transition-colors shrink-0"
                  >
                    <LogOut className="w-3.5 h-3.5" />
                    <span>Sign out</span>
                  </button>
                </div>
              ) : (
                <div className="space-y-3">
                  <div>
                    <div className="text-sm font-medium text-white">Google Account</div>
                    <div className="text-xs text-neutral-500 mt-0.5">
                      {isAuthConfigured
                        ? 'Sign in with your Google account.'
                        : 'Not signed in. Connect your Firebase project configuration in .env to enable Google Sign-In.'}
                    </div>
                  </div>

                  {authError && (
                    <div
                      role="alert"
                      className="border border-neutral-700 bg-black rounded-lg px-3 py-2.5 text-xs text-neutral-200 flex items-start justify-between gap-3"
                    >
                      <span>{authError}</span>
                      <button
                        type="button"
                        onClick={clearAuthError}
                        className="text-neutral-400 hover:text-white underline shrink-0"
                      >
                        Dismiss
                      </button>
                    </div>
                  )}

                  <button
                    type="button"
                    disabled={authBusy}
                    onClick={() => void signInWithGoogle()}
                    className="min-h-[42px] inline-flex items-center justify-center gap-2.5 px-4 py-2 text-xs font-semibold bg-white text-black rounded-lg hover:bg-neutral-200 disabled:opacity-60 transition-colors"
                  >
                    {authBusy ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <svg className="w-3.5 h-3.5 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                        <path
                          fill="#111111"
                          d="M21.35 11.1h-9.18v2.73h6.51c-.33 3.81-3.5 5.44-6.5 5.44C8.36 19.27 5 16.25 5 12c0-4.1 3.2-7.27 7.2-7.27 3.09 0 4.9 1.97 4.9 1.97L19 4.72S16.56 2 12.1 2C6.42 2 2.03 6.8 2.03 12c0 5.05 4.13 10 10.22 10 5.35 0 9.25-3.67 9.25-9.09 0-1.15-.15-1.81-.15-1.81z"
                        />
                      </svg>
                    )}
                    <span>{authBusy ? 'Signing in…' : 'Continue with Google'}</span>
                  </button>
                </div>
              )}
            </div>

            <div className="p-4 space-y-3">
              <div className="flex items-start justify-between gap-3">
                <div className="space-y-0.5 min-w-0">
                  <div className="text-sm font-medium text-white flex items-center gap-2">
                    <span>App</span>
                    {isInstalled && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium bg-emerald-950/50 border border-emerald-500/30 text-emerald-300">
                        <CheckCircle2 className="w-3 h-3" />
                        <span>Installed</span>
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-neutral-500">
                    Version {currentVersion}
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setShowRealInstall(true)}
                  className="min-h-[40px] inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-semibold bg-white text-black rounded-lg hover:bg-neutral-200 transition-colors"
                >
                  <Smartphone className="w-3.5 h-3.5" />
                  <span>Real Install Web</span>
                </button>

                {apkUpdateAvailable && apkAvailable && apkRelease ? (
                  <a
                    href={apkRelease.apkUrl}
                    download
                    className="min-h-[40px] inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-semibold border border-white/80 bg-neutral-900 text-white rounded-lg hover:bg-neutral-800 transition-colors"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Update App</span>
                  </a>
                ) : updateAvailable ? (
                  <button
                    type="button"
                    disabled={updating}
                    onClick={() => void applyUpdate()}
                    className="min-h-[40px] inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-semibold border border-white/80 bg-neutral-900 text-white rounded-lg hover:bg-neutral-800 disabled:opacity-60 transition-colors"
                  >
                    {updating ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <RefreshCw className="w-3.5 h-3.5" />
                    )}
                    <span>Update App</span>
                  </button>
                ) : null}

                <button
                  type="button"
                  disabled={checkingUpdate}
                  onClick={() => void checkForUpdates(true)}
                  className="min-h-[40px] inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-medium border border-neutral-800 text-neutral-300 rounded-lg hover:bg-neutral-900 disabled:opacity-60 transition-colors"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${checkingUpdate ? 'animate-spin' : ''}`} />
                  <span>{checkingUpdate ? 'Checking…' : 'Check for updates'}</span>
                </button>
              </div>

              {(updateAvailable || (apkUpdateAvailable && apkAvailable)) && (
                <p className="text-xs text-neutral-200">
                  {apkUpdateAvailable && apkAvailable && apkRelease
                    ? `Version ${apkRelease.version} APK is ready to download. Install it manually to update — your saved data stays intact.`
                    : latestVersion
                      ? `Version ${latestVersion} is ready to install. Your saved data stays intact.`
                      : 'A new version is ready to install. Your saved data stays intact.'}
                </p>
              )}

              {!updateAvailable && !(apkUpdateAvailable && apkAvailable) && updateCheckMessage && (
                <p className="text-xs text-neutral-400">{updateCheckMessage}</p>
              )}
            </div>

            <div className="p-4 space-y-2.5">
              <div className="text-sm font-medium text-white">Reset Data</div>
              <p className="text-xs text-neutral-500">
                Remove your posts, photos, friends, and profile changes from this browser.
              </p>
              {resetDone && (
                <p className="text-xs text-emerald-300">Data cleared.</p>
              )}
              <button
                type="button"
                onClick={() => setShowResetConfirm(true)}
                className="min-h-[40px] inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium border border-rose-500/40 text-rose-300 rounded-lg hover:bg-rose-950/30 transition-colors"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Clear Data</span>
              </button>
            </div>
          </div>
        </section>
      </div>

      {showResetConfirm && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-sm border border-neutral-800 bg-neutral-950 rounded-2xl p-6 space-y-4">
            <h3 className="text-base font-semibold text-white">Clear all saved data?</h3>
            <p className="text-xs text-neutral-400 leading-relaxed">
              This will permanently remove your posts, photos, comments, friends, and profile changes from this browser.
            </p>
            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={resetBusy}
                onClick={() => setShowResetConfirm(false)}
                className="min-h-[40px] px-4 py-2 text-xs font-medium border border-neutral-800 text-neutral-300 rounded-lg hover:bg-neutral-900"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={resetBusy}
                onClick={() => void handleConfirmReset()}
                className="min-h-[40px] px-4 py-2 text-xs font-semibold bg-rose-600 text-white rounded-lg hover:bg-rose-500 disabled:opacity-50"
              >
                {resetBusy ? 'Clearing…' : 'Confirm'}
              </button>
            </div>
          </div>
        </div>
      )}
      <RealInstallModal open={showRealInstall} onClose={() => setShowRealInstall(false)} />
    </div>
  );
};
