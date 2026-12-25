import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  Bell,
  Camera,
  Check,
  CheckCircle2,
  ChevronRight,
  Crown,
  Download,
  Eye,
  EyeOff,
  FileText,
  Globe,
  Image as ImageIcon,
  KeyRound,
  Loader2,
  Lock,
  LogOut,
  MailCheck,
  Music2,
  RefreshCw,
  Shield,
  ShieldCheck,
  Smartphone,
  Trash2,
  User as UserIcon,
  Users,
} from 'lucide-react';
import defaultCoverImg from '../assets/images/spiderman_default_cover_1797947432025.jpg';
import { Avatar } from './Avatar.tsx';
import { CachedImage } from './CachedImage.tsx';
import { MyPostsView } from './MyPostsView.tsx';
import { MusicApiSettingsPanel } from './MusicApiSettingsPanel.tsx';
import { MusicLibraryView } from './MusicLibraryView.tsx';
import { PremiumView } from './PremiumView.tsx';
import { RealInstallModal } from './RealInstallModal.tsx';
import { SuperAdminDashboard } from './SuperAdminDashboard.tsx';
import { UserBadges } from './UserBadges.tsx';
import { useLocalApp } from '../contexts/LocalAppContext.tsx';
import { usePlatform } from '../contexts/PlatformContext.tsx';
import { usePWA } from '../contexts/PWAContext.tsx';
import { useLiveUser, useUserDirectory } from '../contexts/UserDirectoryContext.tsx';
import { useScreenshotProtection } from '../contexts/ScreenshotProtectionContext.tsx';
import { getMediaObjectUrl, saveMediaBlob } from '../lib/localDb.ts';
import { fetchMusicStatus, getProviderDisplayName } from '../lib/musicApi.ts';
import {
  fetchPushServerConfig,
  getNotificationPermission,
  getNotificationPrefsFromSettings,
  isWebPushSupported,
  requestNotificationPermission,
  subscribeDeviceToWebPush,
  syncPushPreferencesToServer,
  toNotificationSettingsRecord,
  unsubscribeDeviceFromWebPush,
  type EffectiveNotificationPrefs,
  type PushServerConfig,
} from '../lib/notifications.ts';
import { markNotificationRead } from '../lib/platformDb.ts';
import {
  getPostPrivacyDescription,
  getPostPrivacyLabel,
  resolveDefaultPostPrivacy,
} from '../lib/postPrivacy.ts';
import {
  isRealtimeDbConfigured,
  removeUserAvatar,
  removeUserCover,
  saveRealtimeNotificationSettings,
  updateRealtimeUserAllowFriendRequests,
  updateRealtimeUserPostPrivacy,
  updateRealtimeUserProfileVisibility,
  updateRealtimeUserScreenshotProtection,
  uploadUserAvatar,
  uploadUserCover,
} from '../lib/realtimeDb.ts';
import type { MusicConfigStatus, PostPrivacy, ProfileVisibility } from '../lib/types.ts';
import {
  MAX_BIO_LEN,
  MAX_DISPLAY_NAME_LEN,
  MAX_LOCATION_LEN,
  MAX_USERNAME_LEN,
  changePasswordSchema,
  linkPasswordSchema,
  loginSchema,
  profileEditSchema,
  resetEmailSchema,
  validateImageFile,
} from '../lib/validation.ts';
import { extractErrorMessage } from '../lib/utils.ts';

type SettingsSection =
  | 'menu'
  | 'profile_edit'
  | 'account'
  | 'privacy'
  | 'notifications'
  | 'change_password'
  | 'profile_photo'
  | 'cover_photo'
  | 'my_posts'
  | 'music'
  | 'premium'
  | 'music_api'
  | 'super_admin';

interface SettingsViewProps {
  initialSection?: string | null;
  onConsumedInitialSection?: () => void;
  onOpenProfile?: (id: string) => void;
  onGoHome?: () => void;
}

const SECTION_TITLES: Record<
  Exclude<SettingsSection, 'menu' | 'my_posts' | 'premium' | 'super_admin'>,
  string
> = {
  profile_edit: 'Profile Edit',
  account: 'Account',
  privacy: 'Privacy',
  notifications: 'Notifications',
  change_password: 'Change Password',
  profile_photo: 'Change Profile Photo',
  cover_photo: 'Change Cover Photo',
  music: 'Music',
  music_api: 'Music API Settings',
};

export const SettingsView: React.FC<SettingsViewProps> = ({
  initialSection,
  onConsumedInitialSection,
  onOpenProfile,
  onGoHome,
}) => {
  const {
    profile,
    settings,
    authUser,
    isAuthConfigured,
    authBusy,
    authError,
    authNotice,
    signInWithEmail,
    requestPasswordReset,
    resendVerificationEmail,
    refreshAuthUser,
    linkPasswordToAccount,
    changePassword,
    signOut,
    clearAuthError,
    clearAuthNotice,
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

  const { isSuperAdmin, getBadge, notifications, unreadNotifCount } = usePlatform();
  const { setLocalAvatarOverride } = useUserDirectory();
  const { isNativeAndroid } = useScreenshotProtection();
  const { user: liveSelfUser } = useLiveUser(authUser?.uid);
  const [activeSection, setActiveSection] = useState<SettingsSection>('menu');
  const [musicStatus, setMusicStatus] = useState<MusicConfigStatus | null>(null);

  useEffect(() => {
    if (!initialSection) return;
    const allowed: SettingsSection[] = [
      'menu',
      'profile_edit',
      'account',
      'privacy',
      'notifications',
      'change_password',
      'profile_photo',
      'cover_photo',
      'my_posts',
      'music',
      'premium',
      'music_api',
      'super_admin',
    ];
    if (allowed.includes(initialSection as SettingsSection)) {
      setActiveSection(initialSection as SettingsSection);
    }
    onConsumedInitialSection?.();
  }, [initialSection, onConsumedInitialSection]);

  useEffect(() => {
    let cancelled = false;
    void fetchMusicStatus()
      .then((s) => {
        if (!cancelled) setMusicStatus(s);
      })
      .catch(() => {
        if (!cancelled) setMusicStatus(null);
      });
    return () => {
      cancelled = true;
    };
  }, [authUser?.uid, authUser?.emailVerified]);

  // Unsaved-changes modal
  const [pendingBackSection, setPendingBackSection] = useState<SettingsSection | null>(null);

  // Profile Edit state
  const [displayName, setDisplayName] = useState(profile?.displayName || '');
  const [username, setUsername] = useState(profile?.username || '');
  const [bio, setBio] = useState(profile?.bio || '');
  const [location, setLocation] = useState(profile?.location || '');
  const [savingProfile, setSavingProfile] = useState(false);
  const [profileSaved, setProfileSaved] = useState(false);
  const [profileError, setProfileError] = useState<string | null>(null);

  // Profile Photo state
  const [avatarFile, setAvatarFile] = useState<File | null>(null);
  const [avatarPreview, setAvatarPreview] = useState('');
  const [savingAvatar, setSavingAvatar] = useState(false);
  const [removingAvatar, setRemovingAvatar] = useState(false);
  const [avatarNotice, setAvatarNotice] = useState<string | null>(null);
  const [avatarError, setAvatarError] = useState<string | null>(null);

  // Cover Photo state
  const [coverFile, setCoverFile] = useState<File | null>(null);
  const [coverPreview, setCoverPreview] = useState('');
  const [savingCover, setSavingCover] = useState(false);
  const [removingCover, setRemovingCover] = useState(false);
  const [coverNotice, setCoverNotice] = useState<string | null>(null);
  const [coverError, setCoverError] = useState<string | null>(null);

  // Privacy / Notifications feedback
  const [toggleNotice, setToggleNotice] = useState<string | null>(null);
  const [screenshotSaving, setScreenshotSaving] = useState(false);
  const [screenshotError, setScreenshotError] = useState<string | null>(null);
  const [notifSaving, setNotifSaving] = useState(false);
  const [notifError, setNotifError] = useState<string | null>(null);
  const [notifPermission, setNotifPermission] = useState<NotificationPermission | 'unsupported'>(() =>
    getNotificationPermission(),
  );
  const [pushServerConfig, setPushServerConfig] = useState<PushServerConfig | null>(null);
  const [pushSubscribed, setPushSubscribed] = useState(false);

  // Modals
  const [showRealInstall, setShowRealInstall] = useState(false);
  const [showLogoutConfirm, setShowLogoutConfirm] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const [showResetConfirm, setShowResetConfirm] = useState(false);
  const [resetBusy, setResetBusy] = useState(false);
  const [resetDone, setResetDone] = useState(false);

  // Account Settings auth state (when signed out)
  const [settingsAuthMode, setSettingsAuthMode] = useState<'login' | 'forgot'>('login');
  const [settingsEmail, setSettingsEmail] = useState('');
  const [settingsPassword, setSettingsPassword] = useState('');
  const [showSettingsPassword, setShowSettingsPassword] = useState(false);
  const [settingsAuthLocalError, setSettingsAuthLocalError] = useState<string | null>(null);
  const [refreshingVerification, setRefreshingVerification] = useState(false);

  // Change Password / Link Password state
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmNewPassword, setConfirmNewPassword] = useState('');
  const [showCurrentPassword, setShowCurrentPassword] = useState(false);
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [showConfirmNewPassword, setShowConfirmNewPassword] = useState(false);
  const [passwordLocalError, setPasswordLocalError] = useState<string | null>(null);

  const [linkPassword, setLinkPassword] = useState('');
  const [linkConfirmPassword, setLinkConfirmPassword] = useState('');
  const [showLinkPassword, setShowLinkPassword] = useState(false);
  const [linkPasswordError, setLinkPasswordError] = useState<string | null>(null);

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

  const isProfileEditDirty =
    displayName !== profile.displayName ||
    username !== profile.username ||
    bio !== profile.bio ||
    location !== profile.location;
  const isProfilePhotoDirty = Boolean(avatarFile);
  const isCoverPhotoDirty = Boolean(coverFile);
  const isPasswordDirty = Boolean(
    currentPassword || newPassword || confirmNewPassword || linkPassword || linkConfirmPassword,
  );
  const isAccountLoginDirty = Boolean(!authUser && settingsPassword);

  const isSectionDirty = (section: SettingsSection): boolean => {
    switch (section) {
      case 'profile_edit':
        return isProfileEditDirty;
      case 'profile_photo':
        return isProfilePhotoDirty;
      case 'cover_photo':
        return isCoverPhotoDirty;
      case 'change_password':
        return isPasswordDirty;
      case 'account':
        return isAccountLoginDirty;
      default:
        return false;
    }
  };

  const resetSectionDrafts = (section: SettingsSection) => {
    if (section === 'profile_edit') {
      setDisplayName(profile.displayName);
      setUsername(profile.username);
      setBio(profile.bio);
      setLocation(profile.location);
      setProfileError(null);
      setProfileSaved(false);
    } else if (section === 'profile_photo') {
      if (avatarPreview) URL.revokeObjectURL(avatarPreview);
      setAvatarFile(null);
      setAvatarPreview('');
      setAvatarError(null);
      setAvatarNotice(null);
    } else if (section === 'cover_photo') {
      if (coverPreview) URL.revokeObjectURL(coverPreview);
      setCoverFile(null);
      setCoverPreview('');
      setCoverError(null);
      setCoverNotice(null);
    } else if (section === 'change_password') {
      setCurrentPassword('');
      setNewPassword('');
      setConfirmNewPassword('');
      setShowCurrentPassword(false);
      setShowNewPassword(false);
      setShowConfirmNewPassword(false);
      setPasswordLocalError(null);
      setLinkPassword('');
      setLinkConfirmPassword('');
      setShowLinkPassword(false);
      setLinkPasswordError(null);
      clearAuthError();
      clearAuthNotice();
    } else if (section === 'account') {
      setSettingsPassword('');
      setShowSettingsPassword(false);
      setSettingsAuthLocalError(null);
      clearAuthError();
      clearAuthNotice();
    }
  };

  const openSection = (section: SettingsSection) => {
    setToggleNotice(null);
    setProfileSaved(false);
    setProfileError(null);
    setAvatarNotice(null);
    setAvatarError(null);
    setCoverNotice(null);
    setCoverError(null);
    setPasswordLocalError(null);
    setLinkPasswordError(null);
    setSettingsAuthLocalError(null);
    clearAuthError();
    clearAuthNotice();
    setActiveSection(section);
  };

  const handleBack = () => {
    if (isSectionDirty(activeSection)) {
      setPendingBackSection('menu');
      return;
    }
    setToggleNotice(null);
    clearAuthError();
    clearAuthNotice();
    setActiveSection('menu');
  };

  const handleDiscardAndGoBack = () => {
    resetSectionDrafts(activeSection);
    const target = pendingBackSection || 'menu';
    setPendingBackSection(null);
    setActiveSection(target);
  };

  const handlePickImage = (e: React.ChangeEvent<HTMLInputElement>, target: 'avatar' | 'cover') => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    const err = validateImageFile(file);
    if (err) {
      if (target === 'avatar') setAvatarError(err);
      else setCoverError(err);
      return;
    }

    const previewUrl = URL.createObjectURL(file);
    if (target === 'avatar') {
      if (avatarPreview) URL.revokeObjectURL(avatarPreview);
      setAvatarError(null);
      setAvatarNotice(null);
      setAvatarFile(file);
      setAvatarPreview(previewUrl);
    } else {
      if (coverPreview) URL.revokeObjectURL(coverPreview);
      setCoverError(null);
      setCoverNotice(null);
      setCoverFile(file);
      setCoverPreview(previewUrl);
    }
  };

  const handleSaveProfileDetails = async (e: React.FormEvent) => {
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
    try {
      await saveProfile({
        displayName: parsed.data.displayName,
        username: parsed.data.username,
        bio: parsed.data.bio,
        location: parsed.data.location,
      });
      setProfileSaved(true);
    } catch (err) {
      setProfileError(extractErrorMessage(err));
    } finally {
      setSavingProfile(false);
    }
  };

  const handleSaveAvatar = async () => {
    if (!avatarFile) return;
    setSavingAvatar(true);
    setAvatarError(null);
    setAvatarNotice(null);
    try {
      const nextAvatarId = await saveMediaBlob(avatarFile, 'avatar');
      let remoteVersion: number | undefined;
      if (authUser && isRealtimeDbConfigured()) {
        const uploaded = await uploadUserAvatar(authUser.uid, avatarFile);
        remoteVersion = uploaded.version;
      }
      await saveProfile({ avatarMediaId: nextAvatarId });
      if (authUser) {
        const localUrl = await getMediaObjectUrl(nextAvatarId).catch(() => null);
        if (localUrl) {
          setLocalAvatarOverride(authUser.uid, localUrl, remoteVersion);
        }
      }
      if (avatarPreview) URL.revokeObjectURL(avatarPreview);
      setAvatarFile(null);
      setAvatarPreview('');
      setAvatarNotice(
        authUser
          ? 'Profile photo updated across your account.'
          : 'Profile photo updated.',
      );
    } catch (err) {
      setAvatarError(extractErrorMessage(err));
    } finally {
      setSavingAvatar(false);
    }
  };

  const handleRemoveAvatar = async () => {
    setAvatarError(null);
    setAvatarNotice(null);
    if (avatarPreview) {
      URL.revokeObjectURL(avatarPreview);
      setAvatarFile(null);
      setAvatarPreview('');
      return;
    }
    const hasStoredAvatar = Boolean(
      profile.avatarMediaId || profile.avatarRemoteUrl || liveSelfUser?.hasAvatar,
    );
    if (!hasStoredAvatar) return;
    setRemovingAvatar(true);
    try {
      if (authUser && isRealtimeDbConfigured()) {
        await removeUserAvatar(authUser.uid);
        setLocalAvatarOverride(authUser.uid, null, Date.now());
      }
      await saveProfile({ avatarMediaId: null, avatarRemoteUrl: '' });
      setAvatarNotice('Profile photo removed.');
    } catch (err) {
      setAvatarError(extractErrorMessage(err));
    } finally {
      setRemovingAvatar(false);
    }
  };

  const handleSaveCover = async () => {
    if (!coverFile) return;
    setSavingCover(true);
    setCoverError(null);
    setCoverNotice(null);
    try {
      const nextCoverId = await saveMediaBlob(coverFile, 'cover');
      if (authUser && isRealtimeDbConfigured()) {
        await uploadUserCover(authUser.uid, coverFile);
      }
      await saveProfile({ coverMediaId: nextCoverId });
      if (coverPreview) URL.revokeObjectURL(coverPreview);
      setCoverFile(null);
      setCoverPreview('');
      setCoverNotice(
        authUser ? 'Cover photo updated across your account.' : 'Cover photo updated.',
      );
    } catch (err) {
      setCoverError(extractErrorMessage(err));
    } finally {
      setSavingCover(false);
    }
  };

  const handleRemoveCover = async () => {
    setCoverError(null);
    setCoverNotice(null);
    if (coverPreview) {
      URL.revokeObjectURL(coverPreview);
      setCoverFile(null);
      setCoverPreview('');
      return;
    }
    if (!profile.coverMediaId && !liveSelfUser?.hasCover) return;
    setRemovingCover(true);
    try {
      if (authUser && isRealtimeDbConfigured()) {
        await removeUserCover(authUser.uid);
      }
      await saveProfile({ coverMediaId: null });
      setCoverNotice('Cover photo removed.');
    } catch (err) {
      setCoverError(extractErrorMessage(err));
    } finally {
      setRemovingCover(false);
    }
  };

  const handleSaveToggle = async (
    partial: Parameters<typeof saveSettings>[0],
    message = 'Settings saved.',
  ) => {
    await saveSettings(partial);
    if (authUser && isRealtimeDbConfigured()) {
      if (partial.profileVisibility) {
        await updateRealtimeUserProfileVisibility(authUser.uid, partial.profileVisibility).catch(
          () => {},
        );
      }
      if (typeof partial.allowFriendRequests === 'boolean') {
        await updateRealtimeUserAllowFriendRequests(
          authUser.uid,
          partial.allowFriendRequests,
        ).catch(() => {});
      }
    }
    setToggleNotice(message);
  };

  const activePostPrivacy: PostPrivacy = resolveDefaultPostPrivacy(settings);

  const handleSavePostPrivacy = async (nextPrivacy: PostPrivacy) => {
    await saveSettings({ postPrivacy: nextPrivacy });
    if (authUser && isRealtimeDbConfigured()) {
      await updateRealtimeUserPostPrivacy(authUser.uid, nextPrivacy).catch(() => {});
    }
    setToggleNotice(
      `Default post privacy set to ${getPostPrivacyLabel(nextPrivacy)}. Existing posts keep their original privacy.`,
    );
  };

  const handleToggleScreenshotProtection = async () => {
    setScreenshotError(null);
    setToggleNotice(null);
    if (!authUser || !isRealtimeDbConfigured()) {
      setScreenshotError('Please sign in to save Screenshot Protection to your account.');
      return;
    }
    const nextVal = !Boolean(settings.screenshotProtection);
    setScreenshotSaving(true);
    try {
      await updateRealtimeUserScreenshotProtection(authUser.uid, nextVal);
      await saveSettings({ screenshotProtection: nextVal });
      setToggleNotice(
        nextVal
          ? 'Screenshot Protection is ON. Other viewers will have protection enabled on your profile, photos, posts, and messages.'
          : 'Screenshot Protection is OFF.',
      );
    } catch (err) {
      setScreenshotError(extractErrorMessage(err));
    } finally {
      setScreenshotSaving(false);
    }
  };

  useEffect(() => {
    if (activeSection !== 'notifications') return;
    setNotifPermission(getNotificationPermission());
    void fetchPushServerConfig().then(setPushServerConfig);
    if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator && 'PushManager' in window) {
      void navigator.serviceWorker.ready
        .then((reg) => reg.pushManager.getSubscription())
        .then((sub) => setPushSubscribed(Boolean(sub)))
        .catch(() => setPushSubscribed(false));
    }
  }, [activeSection]);

  const notifPrefs: EffectiveNotificationPrefs = getNotificationPrefsFromSettings(settings);

  const persistNotificationPrefs = async (
    next: EffectiveNotificationPrefs,
    noticeText: string,
  ) => {
    setNotifError(null);
    setToggleNotice(null);
    setNotifSaving(true);
    try {
      await saveSettings({
        notificationsEnabled: next.pushEnabled,
        pushNotificationsEnabled: next.pushEnabled,
        messageNotificationsEnabled: next.messageNotifications,
        callNotificationsEnabled: next.callNotifications,
        notificationSoundEnabled: next.soundEnabled,
      });
      if (authUser && isRealtimeDbConfigured()) {
        await saveRealtimeNotificationSettings(authUser.uid, toNotificationSettingsRecord(next));
      }
      await syncPushPreferencesToServer(next);
      setToggleNotice(noticeText);
    } catch (err) {
      setNotifError(extractErrorMessage(err));
    } finally {
      setNotifSaving(false);
    }
  };

  const handleTogglePushMaster = async () => {
    const turningOn = !notifPrefs.pushEnabled;
    setNotifError(null);
    setToggleNotice(null);

    if (!turningOn) {
      await persistNotificationPrefs(
        { ...notifPrefs, pushEnabled: false },
        'Push notifications and notification sounds are OFF.',
      );
      await unsubscribeDeviceFromWebPush(authUser?.uid || null);
      setPushSubscribed(false);
      return;
    }

    // Turning ON: request browser permission properly
    const perm = await requestNotificationPermission();
    setNotifPermission(perm);

    const nextPrefs: EffectiveNotificationPrefs = { ...notifPrefs, pushEnabled: true };

    if (perm === 'denied') {
      await persistNotificationPrefs(
        { ...nextPrefs, pushEnabled: false },
        'Browser notification permission is blocked.',
      );
      setNotifError(
        'Notifications are blocked in your browser. Open Chrome or Android site settings for SPIDERMAN and allow Notifications, then turn Push Notifications back ON.',
      );
      return;
    }

    if (perm === 'unsupported') {
      await persistNotificationPrefs(
        nextPrefs,
        'Saved your preference. This browser does not support system push notifications.',
      );
      return;
    }

    await persistNotificationPrefs(nextPrefs, 'Push notifications enabled.');

    if (authUser && perm === 'granted' && isWebPushSupported()) {
      const subResult = await subscribeDeviceToWebPush(authUser.uid, nextPrefs);
      if (subResult.ok && subResult.subscribed) {
        setPushSubscribed(true);
        setToggleNotice('Push notifications enabled for this device.');
      } else {
        setPushSubscribed(false);
        if (subResult.serverConfigured === false) {
          setNotifError(
            'In-app alerts and browser notifications are active, but background Web Push needs VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY configured on the server.',
          );
        } else if (subResult.reason) {
          setNotifError(subResult.reason);
        }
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

  const handleConfirmLogout = async () => {
    setLoggingOut(true);
    try {
      await signOut();
      setShowLogoutConfirm(false);
      setActiveSection('menu');
    } finally {
      setLoggingOut(false);
    }
  };

  const handleSettingsLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setSettingsAuthLocalError(null);
    clearAuthError();
    clearAuthNotice();
    const parsed = loginSchema.safeParse({
      email: settingsEmail,
      password: settingsPassword,
    });
    if (!parsed.success) {
      setSettingsAuthLocalError(parsed.error.issues[0]?.message || 'Check your email and password.');
      return;
    }
    const ok = await signInWithEmail(parsed.data.email, parsed.data.password);
    if (ok) {
      setSettingsPassword('');
    }
  };

  const handleSettingsReset = async (e: React.FormEvent) => {
    e.preventDefault();
    setSettingsAuthLocalError(null);
    clearAuthError();
    clearAuthNotice();
    const parsed = resetEmailSchema.safeParse({ email: settingsEmail });
    if (!parsed.success) {
      setSettingsAuthLocalError(parsed.error.issues[0]?.message || 'Enter a valid email address.');
      return;
    }
    await requestPasswordReset(parsed.data.email);
  };

  const handleChangePasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setPasswordLocalError(null);
    clearAuthError();
    clearAuthNotice();
    const parsed = changePasswordSchema.safeParse({
      currentPassword,
      newPassword,
      confirmPassword: confirmNewPassword,
    });
    if (!parsed.success) {
      setPasswordLocalError(parsed.error.issues[0]?.message || 'Check your password entries.');
      return;
    }
    const ok = await changePassword(parsed.data.currentPassword, parsed.data.newPassword);
    if (ok) {
      setCurrentPassword('');
      setNewPassword('');
      setConfirmNewPassword('');
    }
  };

  const handleLinkPasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLinkPasswordError(null);
    clearAuthError();
    clearAuthNotice();
    const parsed = linkPasswordSchema.safeParse({
      password: linkPassword,
      confirmPassword: linkConfirmPassword,
    });
    if (!parsed.success) {
      setLinkPasswordError(parsed.error.issues[0]?.message || 'Check your password entries.');
      return;
    }
    const ok = await linkPasswordToAccount(parsed.data.password);
    if (ok) {
      setLinkPassword('');
      setLinkConfirmPassword('');
    }
  };

  const handleCheckVerification = async () => {
    setRefreshingVerification(true);
    clearAuthError();
    clearAuthNotice();
    try {
      await refreshAuthUser();
    } finally {
      setRefreshingVerification(false);
    }
  };

  const hasPasswordProvider = Boolean(authUser?.providerIds?.includes('password'));
  const hasAppUpdate = updateAvailable || (apkUpdateAvailable && apkAvailable);
  const combinedAuthError = settingsAuthLocalError || authError;

  // My Posts stays as its own full dedicated view
  if (activeSection === 'my_posts') {
    return (
      <MyPostsView
        profile={profile}
        onBack={() => setActiveSection('menu')}
        onOpenProfile={onOpenProfile}
        onGoHome={onGoHome}
      />
    );
  }

  // Premium & Get Verified dedicated view (visible to all users)
  if (activeSection === 'premium') {
    return (
      <PremiumView
        onBack={() => setActiveSection('menu')}
        onGoAccount={() => setActiveSection('account')}
      />
    );
  }

  // Super Admin Dashboard (strictly gated by server-verified single Super Admin account)
  if (activeSection === 'super_admin' && isSuperAdmin) {
    return (
      <SuperAdminDashboard
        onBack={() => setActiveSection('menu')}
        onOpenProfile={onOpenProfile}
      />
    );
  }

  const menuItems: Array<{
    id: Exclude<SettingsSection, 'menu'>;
    label: string;
    subtitle: string;
    icon: React.ReactNode;
    badge?: string;
  }> = [
    {
      id: 'profile_edit',
      label: 'Profile Edit',
      subtitle: 'Name, username, bio, and location',
      icon: <UserIcon className="w-4 h-4 text-neutral-300" />,
    },
    {
      id: 'account',
      label: 'Account',
      subtitle: authUser
        ? authUser.emailVerified
          ? authUser.email
          : 'Email verification needed'
        : 'Sign in, app updates, and data',
      icon: <KeyRound className="w-4 h-4 text-neutral-300" />,
      badge: authUser && !authUser.emailVerified ? 'Verify' : undefined,
    },
    {
      id: 'privacy',
      label: 'Privacy',
      subtitle: `Posts: ${getPostPrivacyLabel(activePostPrivacy)} · Profile & requests`,
      icon: <Shield className="w-4 h-4 text-neutral-300" />,
    },
    {
      id: 'notifications',
      label: 'Notifications',
      subtitle:
        unreadNotifCount > 0
          ? `${unreadNotifCount} unread notification${unreadNotifCount === 1 ? '' : 's'}`
          : notifPrefs.pushEnabled
            ? 'Push & sound preferences'
            : 'All push & sounds OFF',
      icon: <Bell className="w-4 h-4 text-neutral-300" />,
      badge: unreadNotifCount > 0 ? String(unreadNotifCount) : undefined,
    },
    {
      id: 'change_password',
      label: 'Change Password',
      subtitle: authUser
        ? hasPasswordProvider
          ? 'Update your account password'
          : 'Add email and password login'
        : 'Sign in to manage your password',
      icon: <Lock className="w-4 h-4 text-neutral-300" />,
    },
    {
      id: 'profile_photo',
      label: 'Change Profile Photo',
      subtitle: 'Upload, change, or remove your photo',
      icon: <Camera className="w-4 h-4 text-neutral-300" />,
    },
    {
      id: 'cover_photo',
      label: 'Change Cover Photo',
      subtitle: 'Upload, change, or remove your cover',
      icon: <ImageIcon className="w-4 h-4 text-neutral-300" />,
    },
    {
      id: 'my_posts',
      label: 'My Posts',
      subtitle: 'View and manage all posts you created',
      icon: <FileText className="w-4 h-4 text-neutral-300" />,
    },
    {
      id: 'music',
      label: 'Music',
      subtitle: 'Upload and listen to your personal music library',
      icon: <Music2 className="w-4 h-4 text-neutral-300" />,
    },
    {
      id: 'premium',
      label: 'Premium',
      subtitle: 'Plans, benefits & Get Verified badge',
      icon: <Crown className="w-4 h-4 text-amber-300" />,
    },
    ...(isSuperAdmin
      ? [
          {
            id: 'super_admin' as const,
            label: 'Super Admin Dashboard',
            subtitle: 'Users, Premium, verification, ads & reports',
            icon: <ShieldCheck className="w-4 h-4 text-white" />,
            badge: 'SUPER ADMIN',
          },
          {
            id: 'music_api' as const,
            label: 'Music API Settings',
            subtitle: musicStatus?.configured && musicStatus.connected
              ? `Connected: ${getProviderDisplayName(musicStatus.provider)}`
              : 'Configure legal music provider (Admin)',
            icon: <Music2 className="w-4 h-4 text-neutral-300" />,
            badge: musicStatus?.configured && musicStatus.connected ? undefined : 'Admin',
          },
        ]
      : []),
  ];

  const renderSubpageHeader = (title: string) => (
    <div className="sticky top-13 lg:top-0 z-20 h-13 px-3 sm:px-5 border-b border-neutral-900 bg-black/95 backdrop-blur-md flex items-center gap-2">
      <button
        type="button"
        onClick={handleBack}
        aria-label="Back to Settings"
        className="min-h-[36px] inline-flex items-center gap-1.5 px-2 rounded-lg text-neutral-300 hover:text-white hover:bg-neutral-900 transition-colors shrink-0"
      >
        <ArrowLeft className="w-4 h-4" />
        <span className="text-xs font-medium hidden sm:inline">Back</span>
      </button>
      <h1 className="text-base font-semibold text-white truncate">{title}</h1>
    </div>
  );

  return (
    <div className="min-h-full w-full max-w-full overflow-x-clip">
      {/* Main Menu */}
      {activeSection === 'menu' && (
        <>
          <div className="sticky top-13 lg:top-0 z-20 h-13 px-4 sm:px-5 border-b border-neutral-900 bg-black/95 backdrop-blur-md flex items-center">
            <h1 className="text-base font-semibold text-white">Settings</h1>
          </div>

          <div className="px-4 py-5 sm:px-5 space-y-5 pb-10">
            {/* Compact Profile Summary */}
            <div className="border border-neutral-900 rounded-xl bg-neutral-950 p-4 flex items-center gap-3.5 min-w-0">
              <Avatar
                userId={authUser?.uid}
                mediaId={profile.avatarMediaId}
                remoteUrl={profile.avatarRemoteUrl}
                name={profile.displayName}
                size="lg"
              />
              <div className="min-w-0 flex-1">
                <div className="text-sm font-semibold text-white flex items-center gap-1.5 flex-wrap">
                  <span className="truncate">{profile.displayName}</span>
                  <UserBadges badge={getBadge(authUser?.uid)} showLabels compact />
                </div>
                <div className="text-xs text-neutral-400 truncate">@{profile.username}</div>
                {authUser?.email && (
                  <div className="text-[11px] text-neutral-500 truncate mt-0.5">
                    {authUser.email}
                  </div>
                )}
              </div>
              {onOpenProfile && (
                <button
                  type="button"
                  onClick={() => onOpenProfile(authUser?.uid || profile.id)}
                  className="min-h-[36px] px-3 py-1.5 rounded-lg border border-neutral-800 bg-black text-xs font-medium text-neutral-200 hover:bg-neutral-900 hover:text-white transition-colors shrink-0"
                >
                  View Profile
                </button>
              )}
            </div>

            {/* Clean Click-to-Open Options List */}
            <nav
              aria-label="Settings menu"
              className="border border-neutral-900 rounded-xl overflow-hidden bg-neutral-950 divide-y divide-neutral-900"
            >
              {menuItems.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => openSection(item.id)}
                  className="w-full min-h-[60px] px-4 py-3 flex items-center justify-between gap-3 text-left hover:bg-neutral-900/70 active:bg-neutral-900 transition-colors"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="w-9 h-9 rounded-lg bg-black border border-neutral-800 flex items-center justify-center shrink-0">
                      {item.icon}
                    </div>
                    <div className="min-w-0">
                      <div className="text-sm font-medium text-white flex items-center gap-2">
                        <span className="truncate">{item.label}</span>
                        {item.badge && (
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-medium bg-amber-950/60 border border-amber-500/30 text-amber-300 shrink-0">
                            {item.badge}
                          </span>
                        )}
                      </div>
                      <div className="text-xs text-neutral-500 truncate">{item.subtitle}</div>
                    </div>
                  </div>
                  <ChevronRight className="w-4 h-4 text-neutral-500 shrink-0" />
                </button>
              ))}
            </nav>

            {/* App Install / Updates & Logout */}
            <div className="border border-neutral-900 rounded-xl overflow-hidden bg-neutral-950 divide-y divide-neutral-900">
              <button
                type="button"
                onClick={() => setShowRealInstall(true)}
                className="w-full min-h-[58px] px-4 py-3 flex items-center justify-between gap-3 text-left hover:bg-neutral-900/70 active:bg-neutral-900 transition-colors"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-9 h-9 rounded-lg bg-black border border-neutral-800 flex items-center justify-center shrink-0">
                    <Smartphone className="w-4 h-4 text-neutral-300" />
                  </div>
                  <div className="min-w-0">
                    <div className="text-sm font-medium text-white flex items-center gap-2 flex-wrap">
                      <span>Real Install Web</span>
                      {isInstalled && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-medium bg-emerald-950/50 border border-emerald-500/30 text-emerald-300">
                          <CheckCircle2 className="w-2.5 h-2.5" />
                          <span>Installed</span>
                        </span>
                      )}
                      {hasAppUpdate && (
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-medium bg-white text-black">
                          Update App
                        </span>
                      )}
                    </div>
                    <div className="text-xs text-neutral-500 truncate">
                      Version {currentVersion}
                    </div>
                  </div>
                </div>
                <ChevronRight className="w-4 h-4 text-neutral-500 shrink-0" />
              </button>

              {authUser ? (
                <button
                  type="button"
                  onClick={() => setShowLogoutConfirm(true)}
                  className="w-full min-h-[58px] px-4 py-3 flex items-center justify-between gap-3 text-left hover:bg-rose-950/20 active:bg-rose-950/30 transition-colors"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="w-9 h-9 rounded-lg bg-black border border-rose-500/30 flex items-center justify-center shrink-0">
                      <LogOut className="w-4 h-4 text-rose-400" />
                    </div>
                    <div className="min-w-0">
                      <div className="text-sm font-medium text-rose-300">Logout</div>
                      <div className="text-xs text-neutral-500 truncate">
                        Sign out of your account
                      </div>
                    </div>
                  </div>
                  <ChevronRight className="w-4 h-4 text-neutral-600 shrink-0" />
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => openSection('account')}
                  className="w-full min-h-[58px] px-4 py-3 flex items-center justify-between gap-3 text-left hover:bg-neutral-900/70 active:bg-neutral-900 transition-colors"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="w-9 h-9 rounded-lg bg-black border border-neutral-800 flex items-center justify-center shrink-0">
                      <LogOut className="w-4 h-4 text-neutral-300" />
                    </div>
                    <div className="min-w-0">
                      <div className="text-sm font-medium text-white">Logout</div>
                      <div className="text-xs text-neutral-500 truncate">
                        Not signed in — tap to open Account
                      </div>
                    </div>
                  </div>
                  <ChevronRight className="w-4 h-4 text-neutral-500 shrink-0" />
                </button>
              )}
            </div>
          </div>
        </>
      )}

      {/* Profile Edit Subpage */}
      {activeSection === 'profile_edit' && (
        <>
          {renderSubpageHeader(SECTION_TITLES.profile_edit)}
          <div className="px-4 py-5 sm:px-5 pb-10">
            <form
              onSubmit={(e) => void handleSaveProfileDetails(e)}
              className="border border-neutral-900 rounded-xl bg-neutral-950 p-4 sm:p-5 space-y-4"
            >
              <div className="grid sm:grid-cols-2 gap-3.5">
                <label className="space-y-1.5 text-xs text-neutral-400">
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

                <label className="space-y-1.5 text-xs text-neutral-400">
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

              <label className="block space-y-1.5 text-xs text-neutral-400">
                <span>Bio</span>
                <textarea
                  rows={4}
                  value={bio}
                  onChange={(e) => {
                    setBio(e.target.value.slice(0, MAX_BIO_LEN));
                    setProfileSaved(false);
                  }}
                  placeholder="Write a short bio…"
                  className="w-full bg-black border border-neutral-800 rounded-lg px-3 py-2.5 text-sm text-white placeholder:text-neutral-600 focus:outline-none focus:border-neutral-600 resize-none"
                />
              </label>

              <label className="block space-y-1.5 text-xs text-neutral-400">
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
                <p
                  role="alert"
                  className="text-xs text-rose-300 bg-rose-950/30 border border-rose-500/30 rounded-lg px-3 py-2"
                >
                  {profileError}
                </p>
              )}

              {profileSaved && (
                <p className="text-xs text-emerald-300 flex items-center gap-1.5">
                  <Check className="w-3.5 h-3.5" />
                  Profile updated.
                </p>
              )}

              <div className="pt-1 flex flex-wrap items-center gap-2">
                <button
                  type="submit"
                  disabled={savingProfile || !isProfileEditDirty}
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
            </form>
          </div>
        </>
      )}

      {/* Account Subpage */}
      {activeSection === 'account' && (
        <>
          {renderSubpageHeader(SECTION_TITLES.account)}
          <div className="px-4 py-5 sm:px-5 space-y-5 pb-10">
            <section className="border border-neutral-900 rounded-xl overflow-hidden bg-neutral-950 divide-y divide-neutral-900">
              <div className="p-4 space-y-3">
                {authUser ? (
                  <div className="space-y-3">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div className="flex items-center gap-3 min-w-0">
                        <Avatar
                          userId={authUser.uid}
                          mediaId={profile.avatarMediaId}
                          remoteUrl={authUser.photoURL || profile.avatarRemoteUrl || null}
                          name={authUser.displayName}
                          size="sm"
                        />
                        <div className="min-w-0">
                          <div className="text-sm font-medium text-white truncate flex items-center gap-2 flex-wrap">
                            <span className="truncate">{authUser.displayName}</span>
                            {authUser.emailVerified ? (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium bg-emerald-950/50 border border-emerald-500/30 text-emerald-300 shrink-0">
                                <CheckCircle2 className="w-3 h-3" />
                                <span>Verified</span>
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium bg-amber-950/50 border border-amber-500/30 text-amber-300 shrink-0">
                                <MailCheck className="w-3 h-3" />
                                <span>Not verified</span>
                              </span>
                            )}
                          </div>
                          <div className="text-xs text-neutral-400 truncate">
                            {authUser.email}
                          </div>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => setShowLogoutConfirm(true)}
                        className="min-h-[40px] inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-medium border border-neutral-800 text-neutral-200 rounded-lg hover:bg-neutral-900 transition-colors shrink-0"
                      >
                        <LogOut className="w-3.5 h-3.5" />
                        <span>Sign out</span>
                      </button>
                    </div>

                    {authError && (
                      <div
                        role="alert"
                        className="border border-rose-500/40 bg-rose-950/30 rounded-lg px-3 py-2.5 text-xs text-rose-200 flex items-start justify-between gap-3"
                      >
                        <span>{authError}</span>
                        <button
                          type="button"
                          onClick={clearAuthError}
                          className="text-rose-300 hover:text-white underline shrink-0"
                        >
                          Dismiss
                        </button>
                      </div>
                    )}

                    {authNotice && (
                      <div
                        role="status"
                        className="border border-emerald-500/40 bg-emerald-950/30 rounded-lg px-3 py-2.5 text-xs text-emerald-200 flex items-start justify-between gap-3"
                      >
                        <span>{authNotice}</span>
                        <button
                          type="button"
                          onClick={clearAuthNotice}
                          className="text-emerald-300 hover:text-white underline shrink-0"
                        >
                          Dismiss
                        </button>
                      </div>
                    )}

                    {!authUser.emailVerified && (
                      <div className="border border-amber-500/30 bg-amber-950/20 rounded-xl p-3 space-y-2.5">
                        <p className="text-xs text-amber-200 leading-relaxed">
                          Verify your email address ({authUser.email}) to keep your account protected.
                        </p>
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            disabled={authBusy}
                            onClick={() => void resendVerificationEmail()}
                            className="min-h-[36px] inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-white text-black rounded-lg hover:bg-neutral-200 disabled:opacity-60 transition-colors"
                          >
                            {authBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : null}
                            <span>Resend Verification Email</span>
                          </button>
                          <button
                            type="button"
                            disabled={refreshingVerification}
                            onClick={() => void handleCheckVerification()}
                            className="min-h-[36px] inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-neutral-700 text-neutral-200 rounded-lg hover:bg-neutral-900 disabled:opacity-60 transition-colors"
                          >
                            <RefreshCw
                              className={`w-3.5 h-3.5 ${refreshingVerification ? 'animate-spin' : ''}`}
                            />
                            <span>I&apos;ve Verified</span>
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="space-y-3">
                    <div>
                      <div className="text-sm font-medium text-white">Email &amp; Password Account</div>
                      <div className="text-xs text-neutral-500 mt-0.5">
                        {isAuthConfigured
                          ? settingsAuthMode === 'login'
                            ? 'Sign in with your email address and password.'
                            : 'Enter your email address to receive a password reset link.'
                          : 'Not signed in. Connect your Firebase project configuration in .env to enable authentication.'}
                      </div>
                    </div>

                    {combinedAuthError && (
                      <div
                        role="alert"
                        className="border border-rose-500/40 bg-rose-950/30 rounded-lg px-3 py-2.5 text-xs text-rose-200 flex items-start justify-between gap-3"
                      >
                        <span>{combinedAuthError}</span>
                        <button
                          type="button"
                          onClick={() => {
                            setSettingsAuthLocalError(null);
                            clearAuthError();
                          }}
                          className="text-rose-300 hover:text-white underline shrink-0"
                        >
                          Dismiss
                        </button>
                      </div>
                    )}

                    {authNotice && (
                      <div
                        role="status"
                        className="border border-emerald-500/40 bg-emerald-950/30 rounded-lg px-3 py-2.5 text-xs text-emerald-200 flex items-start justify-between gap-3"
                      >
                        <span>{authNotice}</span>
                        <button
                          type="button"
                          onClick={clearAuthNotice}
                          className="text-emerald-300 hover:text-white underline shrink-0"
                        >
                          Dismiss
                        </button>
                      </div>
                    )}

                    {settingsAuthMode === 'login' ? (
                      <form
                        onSubmit={(e) => void handleSettingsLogin(e)}
                        noValidate
                        className="space-y-3 max-w-md"
                      >
                        <label className="block space-y-1 text-xs text-neutral-400">
                          <span>Email Address</span>
                          <input
                            type="email"
                            autoComplete="email"
                            value={settingsEmail}
                            onChange={(e) => {
                              setSettingsEmail(e.target.value);
                              if (settingsAuthLocalError) setSettingsAuthLocalError(null);
                            }}
                            placeholder="you@example.com"
                            className="w-full min-h-[42px] bg-black border border-neutral-800 rounded-lg px-3 text-sm text-white placeholder:text-neutral-600 focus:outline-none focus:border-neutral-600"
                          />
                        </label>

                        <div className="space-y-1">
                          <div className="flex items-center justify-between text-xs">
                            <label htmlFor="settings-login-password" className="text-neutral-400">
                              Password
                            </label>
                            <button
                              type="button"
                              onClick={() => {
                                setSettingsAuthLocalError(null);
                                clearAuthError();
                                clearAuthNotice();
                                setSettingsAuthMode('forgot');
                              }}
                              className="text-neutral-400 hover:text-white underline underline-offset-2"
                            >
                              Forgot Password?
                            </button>
                          </div>
                          <div className="relative">
                            <input
                              id="settings-login-password"
                              type={showSettingsPassword ? 'text' : 'password'}
                              autoComplete="current-password"
                              value={settingsPassword}
                              onChange={(e) => {
                                setSettingsPassword(e.target.value);
                                if (settingsAuthLocalError) setSettingsAuthLocalError(null);
                              }}
                              placeholder="Enter your password"
                              className="w-full min-h-[42px] bg-black border border-neutral-800 rounded-lg pl-3 pr-10 text-sm text-white placeholder:text-neutral-600 focus:outline-none focus:border-neutral-600"
                            />
                            <button
                              type="button"
                              onClick={() => setShowSettingsPassword((prev) => !prev)}
                              aria-label={showSettingsPassword ? 'Hide password' : 'Show password'}
                              className="absolute right-1.5 top-1/2 -translate-y-1/2 p-1.5 text-neutral-400 hover:text-white rounded-md"
                            >
                              {showSettingsPassword ? (
                                <EyeOff className="w-4 h-4" />
                              ) : (
                                <Eye className="w-4 h-4" />
                              )}
                            </button>
                          </div>
                        </div>

                        <button
                          type="submit"
                          disabled={authBusy}
                          className="min-h-[42px] inline-flex items-center justify-center gap-2 px-5 py-2 text-xs font-semibold bg-white text-black rounded-lg hover:bg-neutral-200 disabled:opacity-60 transition-colors"
                        >
                          {authBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : null}
                          <span>{authBusy ? 'Signing in…' : 'Login'}</span>
                        </button>
                      </form>
                    ) : (
                      <form
                        onSubmit={(e) => void handleSettingsReset(e)}
                        noValidate
                        className="space-y-3 max-w-md"
                      >
                        <label className="block space-y-1 text-xs text-neutral-400">
                          <span>Email Address</span>
                          <input
                            type="email"
                            autoComplete="email"
                            value={settingsEmail}
                            onChange={(e) => {
                              setSettingsEmail(e.target.value);
                              if (settingsAuthLocalError) setSettingsAuthLocalError(null);
                            }}
                            placeholder="you@example.com"
                            className="w-full min-h-[42px] bg-black border border-neutral-800 rounded-lg px-3 text-sm text-white placeholder:text-neutral-600 focus:outline-none focus:border-neutral-600"
                          />
                        </label>
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="submit"
                            disabled={authBusy}
                            className="min-h-[42px] inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-semibold bg-white text-black rounded-lg hover:bg-neutral-200 disabled:opacity-60 transition-colors"
                          >
                            {authBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : null}
                            <span>{authBusy ? 'Sending…' : 'Send Reset Link'}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setSettingsAuthLocalError(null);
                              clearAuthError();
                              clearAuthNotice();
                              setSettingsAuthMode('login');
                            }}
                            className="min-h-[42px] px-4 py-2 text-xs font-medium border border-neutral-800 text-neutral-300 rounded-lg hover:bg-neutral-900"
                          >
                            Back to Login
                          </button>
                        </div>
                      </form>
                    )}
                  </div>
                )}
              </div>

              {/* App Install & Updates */}
              <div className="p-4 space-y-3">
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
                  <p className="text-xs text-neutral-500">Version {currentVersion}</p>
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
                    <RefreshCw
                      className={`w-3.5 h-3.5 ${checkingUpdate ? 'animate-spin' : ''}`}
                    />
                    <span>{checkingUpdate ? 'Checking…' : 'Check for updates'}</span>
                  </button>
                </div>

                {hasAppUpdate && (
                  <p className="text-xs text-neutral-200">
                    {apkUpdateAvailable && apkAvailable && apkRelease
                      ? `Version ${apkRelease.version} APK is ready to download. Install it manually to update — your saved data stays intact.`
                      : latestVersion
                        ? `Version ${latestVersion} is ready to install. Your saved data stays intact.`
                        : 'A new version is ready to install. Your saved data stays intact.'}
                  </p>
                )}

                {!hasAppUpdate && updateCheckMessage && (
                  <p className="text-xs text-neutral-400">{updateCheckMessage}</p>
                )}
              </div>

              {/* Reset Data */}
              <div className="p-4 space-y-2.5">
                <div className="text-sm font-medium text-white">Reset Data</div>
                <p className="text-xs text-neutral-500">
                  Remove your posts, photos, friends, and profile changes from this browser.
                </p>
                {resetDone && <p className="text-xs text-emerald-300">Data cleared.</p>}
                <button
                  type="button"
                  onClick={() => setShowResetConfirm(true)}
                  className="min-h-[40px] inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium border border-rose-500/40 text-rose-300 rounded-lg hover:bg-rose-950/30 transition-colors"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Clear Data</span>
                </button>
              </div>
            </section>
          </div>
        </>
      )}

      {/* Privacy Subpage */}
      {activeSection === 'privacy' && (
        <>
          {renderSubpageHeader(SECTION_TITLES.privacy)}
          <div className="px-4 py-5 sm:px-5 space-y-4 pb-10">
            {/* Post Privacy (applies to future posts only) */}
            <section className="border border-neutral-900 rounded-xl overflow-hidden bg-neutral-950 p-4 space-y-3">
              <div className="space-y-0.5">
                <h2 className="text-sm font-semibold text-white">Post Privacy</h2>
                <p className="text-xs text-neutral-500 leading-relaxed">
                  Applies automatically to new text and photo posts you create. Existing posts keep their original privacy.
                </p>
              </div>

              <div className="grid gap-2" role="radiogroup" aria-label="Default Post Privacy">
                {(
                  [
                    {
                      value: 'public',
                      icon: <Globe className="w-4 h-4 shrink-0" />,
                    },
                    {
                      value: 'friends',
                      icon: <Users className="w-4 h-4 shrink-0" />,
                    },
                    {
                      value: 'only_me',
                      icon: <Lock className="w-4 h-4 shrink-0" />,
                    },
                  ] as Array<{ value: PostPrivacy; icon: React.ReactNode }>
                ).map((opt) => {
                  const selected = activePostPrivacy === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      onClick={() => void handleSavePostPrivacy(opt.value)}
                      className={`w-full p-3.5 rounded-xl border text-left flex items-start justify-between gap-3 transition-colors ${
                        selected
                          ? 'bg-black border-white/70 text-white'
                          : 'bg-black/50 border-neutral-800 text-neutral-300 hover:border-neutral-600'
                      }`}
                    >
                      <div className="flex items-start gap-3 min-w-0">
                        <span
                          className={`mt-0.5 ${selected ? 'text-white' : 'text-neutral-400'}`}
                        >
                          {opt.icon}
                        </span>
                        <div className="min-w-0">
                          <div className="text-sm font-medium text-white">
                            {getPostPrivacyLabel(opt.value)}
                          </div>
                          <div className="text-xs text-neutral-500 leading-relaxed">
                            {getPostPrivacyDescription(opt.value)}
                          </div>
                        </div>
                      </div>
                      <span
                        className={`mt-1 w-4 h-4 rounded-full border flex items-center justify-center shrink-0 ${
                          selected ? 'border-white bg-white' : 'border-neutral-600'
                        }`}
                      >
                        {selected && <span className="w-1.5 h-1.5 rounded-full bg-black" />}
                      </span>
                    </button>
                  );
                })}
              </div>
            </section>

            <section className="border border-neutral-900 rounded-xl overflow-hidden bg-neutral-950 divide-y divide-neutral-900">
              <div className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <div className="text-sm font-medium text-white">Profile Visibility</div>
                  <div className="text-xs text-neutral-500">Choose who can view your profile.</div>
                </div>
                <select
                  value={settings.profileVisibility}
                  onChange={(e) =>
                    void handleSaveToggle(
                      { profileVisibility: e.target.value as ProfileVisibility },
                      'Profile visibility updated.',
                    )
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
                  <div className="text-xs text-neutral-500">
                    Let others send you friend requests.
                  </div>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={settings.allowFriendRequests}
                  onClick={() =>
                    void handleSaveToggle(
                      { allowFriendRequests: !settings.allowFriendRequests },
                      'Friend request setting updated.',
                    )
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

              <div className="p-4 flex items-center justify-between gap-3">
                <div>
                  <div className="text-sm font-medium text-white">Show Activity Status</div>
                  <div className="text-xs text-neutral-500">
                    Allow friends to see when you are active.
                  </div>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={settings.showActivityStatus}
                  onClick={() =>
                    void handleSaveToggle(
                      { showActivityStatus: !settings.showActivityStatus },
                      'Activity status preference updated.',
                    )
                  }
                  className={`w-11 h-6 rounded-full transition-colors p-0.5 shrink-0 ${
                    settings.showActivityStatus ? 'bg-white' : 'bg-neutral-800'
                  }`}
                >
                  <span
                    className={`block w-5 h-5 rounded-full transition-transform ${
                      settings.showActivityStatus
                        ? 'translate-x-5 bg-black'
                        : 'translate-x-0 bg-neutral-400'
                    }`}
                  />
                </button>
              </div>
            </section>

            {/* Screenshot Protection */}
            <section className="border border-neutral-900 rounded-xl overflow-hidden bg-neutral-950 p-4 space-y-3">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-start gap-3 min-w-0">
                  <span className="mt-0.5 text-neutral-300 shrink-0">
                    <ShieldCheck className="w-4 h-4" />
                  </span>
                  <div className="space-y-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <h2 className="text-sm font-semibold text-white">Screenshot Protection</h2>
                      <span
                        className={`text-[10px] font-medium px-1.5 py-0.5 rounded border ${
                          settings.screenshotProtection
                            ? 'border-emerald-500/40 bg-emerald-950/40 text-emerald-300'
                            : 'border-neutral-800 bg-black text-neutral-500'
                        }`}
                      >
                        {settings.screenshotProtection ? 'ON' : 'OFF'}
                      </span>
                    </div>
                    <p className="text-xs text-neutral-400 leading-relaxed">
                      When enabled, other users viewing your profile, profile photo, cover photo, posts, photos, messages, or audio calls trigger screenshot and screen-recording protection where supported. Your own view stays unaffected.
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={Boolean(settings.screenshotProtection)}
                  aria-label="Toggle Screenshot Protection"
                  disabled={screenshotSaving}
                  onClick={() => void handleToggleScreenshotProtection()}
                  className={`mt-0.5 w-11 h-6 rounded-full transition-colors p-0.5 shrink-0 disabled:opacity-50 ${
                    settings.screenshotProtection ? 'bg-white' : 'bg-neutral-800'
                  }`}
                >
                  <span
                    className={`block w-5 h-5 rounded-full transition-transform ${
                      settings.screenshotProtection
                        ? 'translate-x-5 bg-black'
                        : 'translate-x-0 bg-neutral-400'
                    }`}
                  />
                </button>
              </div>

              <div className="rounded-lg border border-neutral-900 bg-black px-3 py-2.5 text-[11px] text-neutral-500 leading-relaxed space-y-1">
                <p>
                  {isNativeAndroid
                    ? 'Android app detected: OS-level screenshot and screen-recording blocking activates automatically when another user views protected content.'
                    : 'Android APK blocks OS screenshots and screen recordings natively. Web browsers and PWAs cannot fully prevent OS-level screenshots, so only basic save/copy deterrents apply in browsers.'}
                </p>
                <p>
                  No software can prevent another camera or device from photographing the screen.
                </p>
              </div>

              {screenshotError && (
                <p
                  role="alert"
                  className="text-xs text-rose-300 bg-rose-950/30 border border-rose-500/30 rounded-lg px-3 py-2"
                >
                  {screenshotError}
                </p>
              )}
            </section>

            {toggleNotice && (
              <p className="text-xs text-emerald-300 flex items-center gap-1.5 px-1">
                <Check className="w-3.5 h-3.5 shrink-0" />
                <span>{toggleNotice}</span>
              </p>
            )}
          </div>
        </>
      )}

      {/* Notifications Subpage */}
      {activeSection === 'notifications' && (
        <>
          {renderSubpageHeader(SECTION_TITLES.notifications)}
          <div className="px-4 py-5 sm:px-5 space-y-4 pb-10">
            <section className="border border-neutral-900 rounded-xl overflow-hidden bg-neutral-950 divide-y divide-neutral-900">
              {/* Push Notifications Master Toggle */}
              <div className="p-4 flex items-center justify-between gap-3">
                <div className="space-y-0.5 min-w-0">
                  <div className="text-sm font-medium text-white">Push Notifications</div>
                  <div className="text-xs text-neutral-500">
                    When OFF, no web push notifications are displayed and notification sounds are muted.
                  </div>
                </div>
                <button
                  type="button"
                  role="switch"
                  disabled={notifSaving}
                  aria-checked={notifPrefs.pushEnabled}
                  aria-label="Push Notifications"
                  onClick={() => void handleTogglePushMaster()}
                  className={`w-11 h-6 rounded-full transition-colors p-0.5 shrink-0 disabled:opacity-50 ${
                    notifPrefs.pushEnabled ? 'bg-white' : 'bg-neutral-800'
                  }`}
                >
                  <span
                    className={`block w-5 h-5 rounded-full transition-transform ${
                      notifPrefs.pushEnabled
                        ? 'translate-x-5 bg-black'
                        : 'translate-x-0 bg-neutral-400'
                    }`}
                  />
                </button>
              </div>

              {/* Message Notifications */}
              <div className="p-4 flex items-center justify-between gap-3">
                <div className="space-y-0.5 min-w-0">
                  <div className="text-sm font-medium text-white">Message Notifications</div>
                  <div className="text-xs text-neutral-500">
                    Alerts with sender photo, name, and short message preview.
                  </div>
                </div>
                <button
                  type="button"
                  role="switch"
                  disabled={notifSaving || !notifPrefs.pushEnabled}
                  aria-checked={notifPrefs.messageNotifications}
                  aria-label="Message Notifications"
                  onClick={() =>
                    void persistNotificationPrefs(
                      { ...notifPrefs, messageNotifications: !notifPrefs.messageNotifications },
                      !notifPrefs.messageNotifications
                        ? 'Message notifications turned ON.'
                        : 'Message notifications turned OFF.',
                    )
                  }
                  className={`w-11 h-6 rounded-full transition-colors p-0.5 shrink-0 disabled:opacity-40 ${
                    notifPrefs.messageNotifications && notifPrefs.pushEnabled
                      ? 'bg-white'
                      : 'bg-neutral-800'
                  }`}
                >
                  <span
                    className={`block w-5 h-5 rounded-full transition-transform ${
                      notifPrefs.messageNotifications && notifPrefs.pushEnabled
                        ? 'translate-x-5 bg-black'
                        : 'translate-x-0 bg-neutral-400'
                    }`}
                  />
                </button>
              </div>

              {/* Incoming Call Notifications */}
              <div className="p-4 flex items-center justify-between gap-3">
                <div className="space-y-0.5 min-w-0">
                  <div className="text-sm font-medium text-white">Incoming Call Notifications</div>
                  <div className="text-xs text-neutral-500">
                    Show caller photo, name, and Accept / Reject actions where supported.
                  </div>
                </div>
                <button
                  type="button"
                  role="switch"
                  disabled={notifSaving || !notifPrefs.pushEnabled}
                  aria-checked={notifPrefs.callNotifications}
                  aria-label="Incoming Call Notifications"
                  onClick={() =>
                    void persistNotificationPrefs(
                      { ...notifPrefs, callNotifications: !notifPrefs.callNotifications },
                      !notifPrefs.callNotifications
                        ? 'Incoming call notifications turned ON.'
                        : 'Incoming call notifications turned OFF.',
                    )
                  }
                  className={`w-11 h-6 rounded-full transition-colors p-0.5 shrink-0 disabled:opacity-40 ${
                    notifPrefs.callNotifications && notifPrefs.pushEnabled
                      ? 'bg-white'
                      : 'bg-neutral-800'
                  }`}
                >
                  <span
                    className={`block w-5 h-5 rounded-full transition-transform ${
                      notifPrefs.callNotifications && notifPrefs.pushEnabled
                        ? 'translate-x-5 bg-black'
                        : 'translate-x-0 bg-neutral-400'
                    }`}
                  />
                </button>
              </div>

              {/* Notification Sound */}
              <div className="p-4 flex items-center justify-between gap-3">
                <div className="space-y-0.5 min-w-0">
                  <div className="text-sm font-medium text-white">Notification Sound</div>
                  <div className="text-xs text-neutral-500">
                    Play a short chime for new messages and a ringtone for incoming calls while active.
                  </div>
                </div>
                <button
                  type="button"
                  role="switch"
                  disabled={notifSaving || !notifPrefs.pushEnabled}
                  aria-checked={notifPrefs.soundEnabled}
                  aria-label="Notification Sound"
                  onClick={() =>
                    void persistNotificationPrefs(
                      { ...notifPrefs, soundEnabled: !notifPrefs.soundEnabled },
                      !notifPrefs.soundEnabled
                        ? 'Notification sound turned ON.'
                        : 'Notification sound turned OFF.',
                    )
                  }
                  className={`w-11 h-6 rounded-full transition-colors p-0.5 shrink-0 disabled:opacity-40 ${
                    notifPrefs.soundEnabled && notifPrefs.pushEnabled
                      ? 'bg-white'
                      : 'bg-neutral-800'
                  }`}
                >
                  <span
                    className={`block w-5 h-5 rounded-full transition-transform ${
                      notifPrefs.soundEnabled && notifPrefs.pushEnabled
                        ? 'translate-x-5 bg-black'
                        : 'translate-x-0 bg-neutral-400'
                    }`}
                  />
                </button>
              </div>
            </section>

            {/* Permission & Platform Honesty Guidance */}
            {notifPermission === 'denied' && (
              <div className="border border-amber-500/30 bg-amber-950/20 rounded-xl p-3.5 text-xs text-amber-200 leading-relaxed space-y-1">
                <div className="font-semibold text-amber-100">Browser permission is blocked</div>
                <p>
                  To enable notifications in Chrome or Android: tap the lock/tune icon next to the
                  address bar &rarr; Site settings &rarr; Notifications &rarr; Allow, or enable
                  SPIDERMAN under Android Settings &rarr; Apps &rarr; Notifications.
                </p>
              </div>
            )}

            <div className="border border-neutral-900 bg-neutral-950/70 rounded-xl p-3.5 text-[11px] text-neutral-400 leading-relaxed space-y-1.5">
              <div className="flex items-center justify-between gap-2 text-neutral-300 font-medium">
                <span>Background Push Status</span>
                <span className="text-[11px]">
                  {pushServerConfig && !pushServerConfig.configured
                    ? 'Server VAPID keys needed'
                    : pushSubscribed && notifPrefs.pushEnabled
                      ? 'Subscribed on this device'
                      : notifPermission === 'granted'
                        ? 'Browser allowed'
                        : notifPermission === 'denied'
                          ? 'Blocked'
                          : 'Not subscribed'}
                </span>
              </div>
              <p>
                On installed Android Chrome PWAs, background Web Push can alert you when the app
                is closed once server VAPID keys are configured. However, browsers cannot guarantee
                native full-screen incoming-call UI, continuous background ringing, or automatic
                locked-screen WebRTC audio connection.
              </p>
            </div>

            {notifError && (
              <p className="text-xs text-rose-300 px-1 leading-relaxed">{notifError}</p>
            )}

            {toggleNotice && (
              <p className="text-xs text-emerald-300 flex items-center gap-1.5 px-1">
                <Check className="w-3.5 h-3.5 shrink-0" />
                <span>{toggleNotice}</span>
              </p>
            )}

            {authUser && (
              <section className="border border-neutral-900 rounded-xl overflow-hidden bg-neutral-950 divide-y divide-neutral-900">
                <div className="px-4 py-3 text-xs font-semibold uppercase tracking-wider text-neutral-400">
                  Account Updates &amp; Alerts
                </div>
                {notifications.length === 0 ? (
                  <p className="p-4 text-xs text-neutral-500">No notifications yet.</p>
                ) : (
                  notifications.map((n) => (
                    <div
                      key={n.id}
                      className={`p-4 space-y-1.5 ${n.read ? 'opacity-70' : 'bg-neutral-900/40'}`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="text-sm font-medium text-white">{n.title}</div>
                        {!n.read && (
                          <button
                            type="button"
                            onClick={() => void markNotificationRead(authUser.uid, n.id)}
                            className="text-[11px] text-sky-400 hover:underline whitespace-nowrap shrink-0"
                          >
                            Mark read
                          </button>
                        )}
                      </div>
                      <p className="text-xs text-neutral-300 leading-relaxed">{n.message}</p>
                      <div className="text-[10px] text-neutral-500">
                        {new Date(n.createdAt).toLocaleString()}
                      </div>
                    </div>
                  ))
                )}
              </section>
            )}
          </div>
        </>
      )}

      {/* Personal Music Library Subpage */}
      {activeSection === 'music' && (
        <>
          {renderSubpageHeader(SECTION_TITLES.music)}
          <div className="px-4 py-5 sm:px-5 pb-10">
            <MusicLibraryView onGoAccount={() => openSection('account')} />
          </div>
        </>
      )}

      {/* Music API Settings Subpage (Super Admin only) */}
      {activeSection === 'music_api' && isSuperAdmin && (
        <>
          {renderSubpageHeader(SECTION_TITLES.music_api)}
          <div className="px-4 py-5 sm:px-5 pb-10">
            <MusicApiSettingsPanel onStatusChanged={setMusicStatus} />
          </div>
        </>
      )}

      {/* Change Password Subpage */}
      {activeSection === 'change_password' && (
        <>
          {renderSubpageHeader(SECTION_TITLES.change_password)}
          <div className="px-4 py-5 sm:px-5 pb-10">
            <section className="border border-neutral-900 rounded-xl bg-neutral-950 p-4 sm:p-5 space-y-4">
              {!authUser ? (
                <div className="space-y-3 py-4 text-center">
                  <Lock className="w-6 h-6 text-neutral-500 mx-auto" />
                  <p className="text-sm font-medium text-white">Sign in to change your password</p>
                  <p className="text-xs text-neutral-500 max-w-xs mx-auto">
                    Log in under Account settings first, then return here to update your password.
                  </p>
                  <button
                    type="button"
                    onClick={() => openSection('account')}
                    className="min-h-[40px] px-4 py-2 text-xs font-semibold bg-white text-black rounded-lg hover:bg-neutral-200 transition-colors"
                  >
                    Open Account
                  </button>
                </div>
              ) : !hasPasswordProvider ? (
                <form
                  onSubmit={(e) => void handleLinkPasswordSubmit(e)}
                  noValidate
                  className="space-y-4 max-w-md"
                >
                  <div className="space-y-1">
                    <h2 className="text-sm font-semibold text-white">
                      Set up Email &amp; Password Login
                    </h2>
                    <p className="text-xs text-neutral-400 leading-relaxed">
                      Add a password to sign in with {authUser.email} without creating a duplicate
                      account or losing your data.
                    </p>
                  </div>

                  {(linkPasswordError || authError) && (
                    <p
                      role="alert"
                      className="text-xs text-rose-300 bg-rose-950/30 border border-rose-500/30 rounded-lg px-3 py-2"
                    >
                      {linkPasswordError || authError}
                    </p>
                  )}

                  {authNotice && (
                    <p
                      role="status"
                      className="text-xs text-emerald-200 bg-emerald-950/30 border border-emerald-500/30 rounded-lg px-3 py-2"
                    >
                      {authNotice}
                    </p>
                  )}

                  <div className="space-y-1.5">
                    <label htmlFor="link-new-password" className="text-xs text-neutral-400">
                      New Password
                    </label>
                    <div className="relative">
                      <input
                        id="link-new-password"
                        type={showLinkPassword ? 'text' : 'password'}
                        autoComplete="new-password"
                        value={linkPassword}
                        onChange={(e) => {
                          setLinkPassword(e.target.value);
                          if (linkPasswordError) setLinkPasswordError(null);
                        }}
                        placeholder="At least 8 characters"
                        className="w-full min-h-[42px] bg-black border border-neutral-800 rounded-lg pl-3 pr-10 text-sm text-white placeholder:text-neutral-600 focus:outline-none focus:border-neutral-600"
                      />
                      <button
                        type="button"
                        onClick={() => setShowLinkPassword((prev) => !prev)}
                        aria-label={showLinkPassword ? 'Hide password' : 'Show password'}
                        className="absolute right-1.5 top-1/2 -translate-y-1/2 p-1.5 text-neutral-400 hover:text-white rounded-md"
                      >
                        {showLinkPassword ? (
                          <EyeOff className="w-4 h-4" />
                        ) : (
                          <Eye className="w-4 h-4" />
                        )}
                      </button>
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <label htmlFor="link-confirm-password" className="text-xs text-neutral-400">
                      Confirm Password
                    </label>
                    <input
                      id="link-confirm-password"
                      type={showLinkPassword ? 'text' : 'password'}
                      autoComplete="new-password"
                      value={linkConfirmPassword}
                      onChange={(e) => {
                        setLinkConfirmPassword(e.target.value);
                        if (linkPasswordError) setLinkPasswordError(null);
                      }}
                      placeholder="Re-enter password"
                      className="w-full min-h-[42px] bg-black border border-neutral-800 rounded-lg px-3 text-sm text-white placeholder:text-neutral-600 focus:outline-none focus:border-neutral-600"
                    />
                  </div>

                  <p className="text-[11px] text-neutral-500">
                    Use at least 8 characters with a letter and a number.
                  </p>

                  <button
                    type="submit"
                    disabled={authBusy}
                    className="min-h-[42px] inline-flex items-center gap-2 px-5 py-2 text-xs font-semibold bg-white text-black rounded-lg hover:bg-neutral-200 disabled:opacity-60 transition-colors"
                  >
                    {authBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : null}
                    <span>Save Password</span>
                  </button>
                </form>
              ) : (
                <form
                  onSubmit={(e) => void handleChangePasswordSubmit(e)}
                  noValidate
                  className="space-y-4 max-w-md"
                >
                  <p className="text-xs text-neutral-400 leading-relaxed">
                    Enter your current password and choose a new password for{' '}
                    <span className="text-neutral-200">{authUser.email}</span>.
                  </p>

                  {(passwordLocalError || authError) && (
                    <p
                      role="alert"
                      className="text-xs text-rose-300 bg-rose-950/30 border border-rose-500/30 rounded-lg px-3 py-2"
                    >
                      {passwordLocalError || authError}
                    </p>
                  )}

                  {authNotice && (
                    <p
                      role="status"
                      className="text-xs text-emerald-200 bg-emerald-950/30 border border-emerald-500/30 rounded-lg px-3 py-2 flex items-center gap-1.5"
                    >
                      <Check className="w-3.5 h-3.5 shrink-0" />
                      <span>{authNotice}</span>
                    </p>
                  )}

                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-xs">
                      <label htmlFor="current-password" className="text-neutral-400">
                        Current Password
                      </label>
                      {authUser.email && (
                        <button
                          type="button"
                          disabled={authBusy}
                          onClick={() => void requestPasswordReset(authUser.email)}
                          className="text-neutral-400 hover:text-white underline underline-offset-2 disabled:opacity-50"
                        >
                          Forgot Password?
                        </button>
                      )}
                    </div>
                    <div className="relative">
                      <input
                        id="current-password"
                        type={showCurrentPassword ? 'text' : 'password'}
                        autoComplete="current-password"
                        value={currentPassword}
                        onChange={(e) => {
                          setCurrentPassword(e.target.value);
                          if (passwordLocalError) setPasswordLocalError(null);
                        }}
                        placeholder="Enter current password"
                        className="w-full min-h-[42px] bg-black border border-neutral-800 rounded-lg pl-3 pr-10 text-sm text-white placeholder:text-neutral-600 focus:outline-none focus:border-neutral-600"
                      />
                      <button
                        type="button"
                        onClick={() => setShowCurrentPassword((prev) => !prev)}
                        aria-label={showCurrentPassword ? 'Hide password' : 'Show password'}
                        className="absolute right-1.5 top-1/2 -translate-y-1/2 p-1.5 text-neutral-400 hover:text-white rounded-md"
                      >
                        {showCurrentPassword ? (
                          <EyeOff className="w-4 h-4" />
                        ) : (
                          <Eye className="w-4 h-4" />
                        )}
                      </button>
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <label htmlFor="new-password" className="text-xs text-neutral-400">
                      New Password
                    </label>
                    <div className="relative">
                      <input
                        id="new-password"
                        type={showNewPassword ? 'text' : 'password'}
                        autoComplete="new-password"
                        value={newPassword}
                        onChange={(e) => {
                          setNewPassword(e.target.value);
                          if (passwordLocalError) setPasswordLocalError(null);
                        }}
                        placeholder="At least 8 characters"
                        className="w-full min-h-[42px] bg-black border border-neutral-800 rounded-lg pl-3 pr-10 text-sm text-white placeholder:text-neutral-600 focus:outline-none focus:border-neutral-600"
                      />
                      <button
                        type="button"
                        onClick={() => setShowNewPassword((prev) => !prev)}
                        aria-label={showNewPassword ? 'Hide new password' : 'Show new password'}
                        className="absolute right-1.5 top-1/2 -translate-y-1/2 p-1.5 text-neutral-400 hover:text-white rounded-md"
                      >
                        {showNewPassword ? (
                          <EyeOff className="w-4 h-4" />
                        ) : (
                          <Eye className="w-4 h-4" />
                        )}
                      </button>
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <label htmlFor="confirm-new-password" className="text-xs text-neutral-400">
                      Confirm New Password
                    </label>
                    <div className="relative">
                      <input
                        id="confirm-new-password"
                        type={showConfirmNewPassword ? 'text' : 'password'}
                        autoComplete="new-password"
                        value={confirmNewPassword}
                        onChange={(e) => {
                          setConfirmNewPassword(e.target.value);
                          if (passwordLocalError) setPasswordLocalError(null);
                        }}
                        placeholder="Re-enter new password"
                        className="w-full min-h-[42px] bg-black border border-neutral-800 rounded-lg pl-3 pr-10 text-sm text-white placeholder:text-neutral-600 focus:outline-none focus:border-neutral-600"
                      />
                      <button
                        type="button"
                        onClick={() => setShowConfirmNewPassword((prev) => !prev)}
                        aria-label={
                          showConfirmNewPassword ? 'Hide confirm password' : 'Show confirm password'
                        }
                        className="absolute right-1.5 top-1/2 -translate-y-1/2 p-1.5 text-neutral-400 hover:text-white rounded-md"
                      >
                        {showConfirmNewPassword ? (
                          <EyeOff className="w-4 h-4" />
                        ) : (
                          <Eye className="w-4 h-4" />
                        )}
                      </button>
                    </div>
                  </div>

                  <p className="text-[11px] text-neutral-500">
                    Use at least 8 characters with a letter and a number.
                  </p>

                  <button
                    type="submit"
                    disabled={authBusy}
                    className="min-h-[42px] inline-flex items-center gap-2 px-5 py-2 text-xs font-semibold bg-white text-black rounded-lg hover:bg-neutral-200 disabled:opacity-60 transition-colors"
                  >
                    {authBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : null}
                    <span>{authBusy ? 'Updating…' : 'Update Password'}</span>
                  </button>
                </form>
              )}
            </section>
          </div>
        </>
      )}

      {/* Change Profile Photo Subpage */}
      {activeSection === 'profile_photo' && (
        <>
          {renderSubpageHeader(SECTION_TITLES.profile_photo)}
          <div className="px-4 py-5 sm:px-5 pb-10">
            <section className="border border-neutral-900 rounded-xl bg-neutral-950 p-5 sm:p-6 space-y-5 flex flex-col items-center text-center">
              <div className="relative">
                <Avatar
                  userId={authUser?.uid}
                  mediaId={profile.avatarMediaId}
                  remoteUrl={profile.avatarRemoteUrl}
                  previewSrc={avatarPreview || null}
                  name={profile.displayName}
                  size="xl"
                  className="border-4 border-black"
                />
                <input
                  ref={avatarInputRef}
                  type="file"
                  accept="image/jpeg,image/png,image/webp,image/gif"
                  className="hidden"
                  onChange={(e) => handlePickImage(e, 'avatar')}
                />
              </div>

              <div className="space-y-1">
                <div className="text-sm font-semibold text-white">{profile.displayName}</div>
                <p className="text-xs text-neutral-500 max-w-xs">
                  Upload a JPEG, PNG, WebP, or GIF image up to 10 MB. Your photo updates automatically
                  everywhere across your account.
                </p>
              </div>

              {avatarError && (
                <p
                  role="alert"
                  className="w-full max-w-sm text-xs text-rose-300 bg-rose-950/30 border border-rose-500/30 rounded-lg px-3 py-2"
                >
                  {avatarError}
                </p>
              )}

              {avatarNotice && (
                <p className="text-xs text-emerald-300 flex items-center gap-1.5">
                  <Check className="w-3.5 h-3.5" />
                  <span>{avatarNotice}</span>
                </p>
              )}

              <div className="flex flex-wrap items-center justify-center gap-2.5">
                <button
                  type="button"
                  onClick={() => avatarInputRef.current?.click()}
                  disabled={savingAvatar || removingAvatar}
                  className="min-h-[42px] inline-flex items-center gap-2 px-4 py-2 text-xs font-medium border border-neutral-700 bg-black rounded-lg text-white hover:bg-neutral-900 disabled:opacity-50 transition-colors"
                >
                  <Camera className="w-4 h-4" />
                  <span>{avatarPreview ? 'Choose Another Photo' : 'Choose Photo'}</span>
                </button>

                {avatarFile && (
                  <button
                    type="button"
                    disabled={savingAvatar}
                    onClick={() => void handleSaveAvatar()}
                    className="min-h-[42px] inline-flex items-center gap-2 px-5 py-2 text-xs font-semibold bg-white text-black rounded-lg hover:bg-neutral-200 disabled:opacity-50 transition-colors"
                  >
                    {savingAvatar ? (
                      <>
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        <span>Saving…</span>
                      </>
                    ) : (
                      <span>Save Photo</span>
                    )}
                  </button>
                )}

                {(avatarPreview || profile.avatarMediaId || profile.avatarRemoteUrl || liveSelfUser?.hasAvatar) && (
                  <button
                    type="button"
                    disabled={removingAvatar || savingAvatar}
                    onClick={() => void handleRemoveAvatar()}
                    className="min-h-[42px] inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium border border-neutral-800 rounded-lg text-neutral-300 hover:text-rose-300 hover:border-rose-500/40 disabled:opacity-50 transition-colors"
                  >
                    {removingAvatar ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Trash2 className="w-3.5 h-3.5" />
                    )}
                    <span>Remove</span>
                  </button>
                )}
              </div>
            </section>
          </div>
        </>
      )}

      {/* Change Cover Photo Subpage */}
      {activeSection === 'cover_photo' && (
        <>
          {renderSubpageHeader(SECTION_TITLES.cover_photo)}
          <div className="px-4 py-5 sm:px-5 pb-10">
            <section className="border border-neutral-900 rounded-xl overflow-hidden bg-neutral-950">
              <div className="relative h-44 sm:h-56 bg-black border-b border-neutral-900">
                {coverPreview ? (
                  <img
                    src={coverPreview}
                    alt="Cover preview"
                    className="w-full h-full object-cover"
                  />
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
              </div>

              <div className="p-4 sm:p-5 space-y-4">
                <p className="text-xs text-neutral-500">
                  Upload a JPEG, PNG, WebP, or GIF cover image up to 10 MB. It syncs automatically
                  with your account profile according to your profile visibility setting.
                </p>

                {coverError && (
                  <p
                    role="alert"
                    className="text-xs text-rose-300 bg-rose-950/30 border border-rose-500/30 rounded-lg px-3 py-2"
                  >
                    {coverError}
                  </p>
                )}

                {coverNotice && (
                  <p className="text-xs text-emerald-300 flex items-center gap-1.5">
                    <Check className="w-3.5 h-3.5" />
                    <span>{coverNotice}</span>
                  </p>
                )}

                <div className="flex flex-wrap items-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => coverInputRef.current?.click()}
                    disabled={savingCover || removingCover}
                    className="min-h-[42px] inline-flex items-center gap-2 px-4 py-2 text-xs font-medium border border-neutral-700 bg-black rounded-lg text-white hover:bg-neutral-900 disabled:opacity-50 transition-colors"
                  >
                    <Camera className="w-4 h-4" />
                    <span>{coverPreview ? 'Choose Another Cover' : 'Choose Cover Photo'}</span>
                  </button>

                  {coverFile && (
                    <button
                      type="button"
                      disabled={savingCover}
                      onClick={() => void handleSaveCover()}
                      className="min-h-[42px] inline-flex items-center gap-2 px-5 py-2 text-xs font-semibold bg-white text-black rounded-lg hover:bg-neutral-200 disabled:opacity-50 transition-colors"
                    >
                      {savingCover ? (
                        <>
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          <span>Saving…</span>
                        </>
                      ) : (
                        <span>Save Cover Photo</span>
                      )}
                    </button>
                  )}

                  {(coverPreview || profile.coverMediaId || liveSelfUser?.hasCover) && (
                    <button
                      type="button"
                      disabled={removingCover || savingCover}
                      onClick={() => void handleRemoveCover()}
                      className="min-h-[42px] inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium border border-neutral-800 rounded-lg text-neutral-300 hover:text-rose-300 hover:border-rose-500/40 disabled:opacity-50 transition-colors"
                    >
                      {removingCover ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Trash2 className="w-3.5 h-3.5" />
                      )}
                      <span>Remove</span>
                    </button>
                  )}
                </div>
              </div>
            </section>
          </div>
        </>
      )}

      {/* Unsaved Changes Warning Modal */}
      {pendingBackSection && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-sm border border-neutral-800 bg-neutral-950 rounded-2xl p-6 space-y-4">
            <h3 className="text-base font-semibold text-white">Discard unsaved changes?</h3>
            <p className="text-xs text-neutral-400 leading-relaxed">
              You have unsaved changes on this page. Leaving now will discard them.
            </p>
            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setPendingBackSection(null)}
                className="min-h-[40px] px-4 py-2 text-xs font-medium border border-neutral-800 text-neutral-200 rounded-lg hover:bg-neutral-900"
              >
                Keep Editing
              </button>
              <button
                type="button"
                onClick={handleDiscardAndGoBack}
                className="min-h-[40px] px-4 py-2 text-xs font-semibold bg-rose-600 text-white rounded-lg hover:bg-rose-500"
              >
                Discard &amp; Go Back
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Logout Confirmation Modal */}
      {showLogoutConfirm && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-sm border border-neutral-800 bg-neutral-950 rounded-2xl p-6 space-y-4">
            <h3 className="text-base font-semibold text-white">Log out of SPIDERMAN?</h3>
            <p className="text-xs text-neutral-400 leading-relaxed">
              You can sign back in anytime with your email and password.
            </p>
            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={loggingOut}
                onClick={() => setShowLogoutConfirm(false)}
                className="min-h-[40px] px-4 py-2 text-xs font-medium border border-neutral-800 text-neutral-300 rounded-lg hover:bg-neutral-900"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={loggingOut}
                onClick={() => void handleConfirmLogout()}
                className="min-h-[40px] px-4 py-2 text-xs font-semibold bg-rose-600 text-white rounded-lg hover:bg-rose-500 disabled:opacity-50"
              >
                {loggingOut ? 'Logging out…' : 'Logout'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Reset Data Confirmation Modal */}
      {showResetConfirm && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-sm border border-neutral-800 bg-neutral-950 rounded-2xl p-6 space-y-4">
            <h3 className="text-base font-semibold text-white">Clear all saved data?</h3>
            <p className="text-xs text-neutral-400 leading-relaxed">
              This will permanently remove your posts, photos, comments, friends, and profile
              changes from this browser.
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
