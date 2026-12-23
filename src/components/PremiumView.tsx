import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  BadgeCheck,
  Check,
  CheckCircle2,
  Clock,
  Crown,
  Image as ImageIcon,
  Loader2,
  Palette,
  XCircle,
} from 'lucide-react';
import { useLocalApp } from '../contexts/LocalAppContext.tsx';
import { usePlatform } from '../contexts/PlatformContext.tsx';
import {
  PLAN_META,
  PROFILE_THEMES,
  getPlanPrice,
  isBadgePremiumActive,
  isMembershipActive,
} from '../lib/adminConfig.ts';
import {
  subscribeOwnPremiumApplications,
  subscribeOwnVerificationApplications,
  submitPremiumApplication,
  submitVerificationApplication,
  updateUserProfileTheme,
} from '../lib/platformDb.ts';
import { isRealtimeDbConfigured } from '../lib/realtimeDb.ts';
import type {
  PremiumApplicationRecord,
  PremiumPlanId,
  ProfileThemeId,
  VerificationApplicationRecord,
} from '../lib/types.ts';
import { validateImageFile } from '../lib/validation.ts';

interface PremiumViewProps {
  onBack: () => void;
  onGoAccount?: () => void;
}

export const PremiumView: React.FC<PremiumViewProps> = ({ onBack, onGoAccount }) => {
  const { authUser, profile } = useLocalApp();
  const { platformConfig, myMembership, getBadge } = usePlatform();

  const [tab, setTab] = useState<'premium' | 'verified'>('premium');
  const [selectedPlan, setSelectedPlan] = useState<PremiumPlanId>('monthly');

  // Premium application form
  const [paymentMethod, setPaymentMethod] = useState('');
  const [transactionId, setTransactionId] = useState('');
  const [screenshotFile, setScreenshotFile] = useState<File | null>(null);
  const [submittingPrem, setSubmittingPrem] = useState(false);
  const [premError, setPremError] = useState<string | null>(null);
  const [premSuccess, setPremSuccess] = useState<string | null>(null);
  const [premApps, setPremApps] = useState<PremiumApplicationRecord[]>([]);
  const premFileRef = useRef<HTMLInputElement>(null);

  // Verification application form
  const [verPaymentMethod, setVerPaymentMethod] = useState('');
  const [verTxId, setVerTxId] = useState('');
  const [verNote, setVerNote] = useState('');
  const [verFile, setVerFile] = useState<File | null>(null);
  const [submittingVer, setSubmittingVer] = useState(false);
  const [verError, setVerError] = useState<string | null>(null);
  const [verSuccess, setVerSuccess] = useState<string | null>(null);
  const [verApps, setVerApps] = useState<VerificationApplicationRecord[]>([]);
  const verFileRef = useRef<HTMLInputElement>(null);

  // Theme selection (active Premium only)
  const [savingTheme, setSavingTheme] = useState<ProfileThemeId | null>(null);
  const [themeNotice, setThemeNotice] = useState<string | null>(null);

  const myBadge = getBadge(authUser?.uid);
  const premiumActive = isMembershipActive(myMembership) || isBadgePremiumActive(myBadge);
  const badgeVerified = Boolean(myBadge?.verified);

  useEffect(() => {
    if (!authUser?.uid || !isRealtimeDbConfigured()) {
      setPremApps([]);
      setVerApps([]);
      return;
    }
    const unsubPrem = subscribeOwnPremiumApplications(authUser.uid, setPremApps);
    const unsubVer = subscribeOwnVerificationApplications(authUser.uid, setVerApps);
    return () => {
      unsubPrem();
      unsubVer();
    };
  }, [authUser?.uid]);

  const handleScreenshotPick = (
    e: React.ChangeEvent<HTMLInputElement>,
    setter: (f: File | null) => void,
    errSetter: (s: string | null) => void,
  ) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const err = validateImageFile(file);
    if (err) {
      errSetter(err);
      return;
    }
    errSetter(null);
    setter(file);
  };

  const handleSubmitPremium = async (e: React.FormEvent) => {
    e.preventDefault();
    setPremError(null);
    setPremSuccess(null);
    if (!authUser || !profile) {
      setPremError('Please sign in first to apply for Premium.');
      return;
    }
    if (!paymentMethod.trim()) {
      setPremError('Enter the payment method you used.');
      return;
    }
    if (!transactionId.trim()) {
      setPremError('Enter your transaction ID or payment reference.');
      return;
    }

    setSubmittingPrem(true);
    try {
      await submitPremiumApplication({
        userId: authUser.uid,
        username: profile.username || authUser.email.split('@')[0] || 'member',
        email: authUser.email,
        plan: selectedPlan,
        config: platformConfig,
        paymentMethod,
        transactionId,
        screenshotFile,
      });
      setPaymentMethod('');
      setTransactionId('');
      setScreenshotFile(null);
      setPremSuccess(
        'Application submitted! Status is Pending until the Super Admin confirms payment and approves it.',
      );
    } catch (err) {
      setPremError(err instanceof Error ? err.message : 'Unable to submit application.');
    } finally {
      setSubmittingPrem(false);
    }
  };

  const handleSubmitVerification = async (e: React.FormEvent) => {
    e.preventDefault();
    setVerError(null);
    setVerSuccess(null);
    if (!authUser || !profile) {
      setVerError('Please sign in first to apply for verification.');
      return;
    }
    if (!platformConfig.verificationSettings.enabled) {
      setVerError('Verification applications are currently paused by the Super Admin.');
      return;
    }
    if (!verPaymentMethod.trim()) {
      setVerError('Enter the payment method you used.');
      return;
    }
    if (!verTxId.trim()) {
      setVerError('Enter your transaction ID or payment reference.');
      return;
    }

    setSubmittingVer(true);
    try {
      await submitVerificationApplication({
        userId: authUser.uid,
        username: profile.username || authUser.email.split('@')[0] || 'member',
        email: authUser.email,
        paymentMethod: verPaymentMethod,
        transactionId: verTxId,
        note: verNote,
        screenshotFile: verFile,
      });
      setVerPaymentMethod('');
      setVerTxId('');
      setVerNote('');
      setVerFile(null);
      setVerSuccess(
        'Verification application submitted! It will remain Pending until reviewed by the Super Admin.',
      );
    } catch (err) {
      setVerError(err instanceof Error ? err.message : 'Unable to submit verification application.');
    } finally {
      setSubmittingVer(false);
    }
  };

  const handleSelectTheme = async (themeId: ProfileThemeId) => {
    if (!authUser) return;
    setSavingTheme(themeId);
    setThemeNotice(null);
    try {
      await updateUserProfileTheme(authUser.uid, themeId);
      setThemeNotice('Profile theme updated.');
    } catch {
      setThemeNotice('Could not save theme right now.');
    } finally {
      setSavingTheme(null);
    }
  };

  const statusChip = (status: 'pending' | 'approved' | 'rejected') => {
    if (status === 'approved') {
      return (
        <span className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-400">
          <CheckCircle2 className="w-3.5 h-3.5" />
          Approved
        </span>
      );
    }
    if (status === 'rejected') {
      return (
        <span className="inline-flex items-center gap-1 text-[11px] font-medium text-rose-400">
          <XCircle className="w-3.5 h-3.5" />
          Rejected
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1 text-[11px] font-medium text-amber-300">
        <Clock className="w-3.5 h-3.5" />
        Pending
      </span>
    );
  };

  return (
    <div className="min-h-full w-full max-w-full overflow-x-clip">
      <div className="sticky top-13 lg:top-0 z-20 h-13 px-3 sm:px-5 border-b border-neutral-900 bg-black/95 backdrop-blur-md flex items-center gap-2">
        <button
          type="button"
          onClick={onBack}
          aria-label="Back to Settings"
          className="min-h-[36px] inline-flex items-center gap-1.5 px-2 rounded-lg text-neutral-300 hover:text-white hover:bg-neutral-900 transition-colors shrink-0"
        >
          <ArrowLeft className="w-4 h-4" />
          <span className="text-xs font-medium hidden sm:inline">Back</span>
        </button>
        <h1 className="text-base font-semibold text-white truncate">Premium</h1>
      </div>

      {/* Tabs: Premium Membership vs Get Verified */}
      <div className="px-4 sm:px-5 pt-3 border-b border-neutral-900 flex items-center gap-5">
        <button
          type="button"
          onClick={() => setTab('premium')}
          className={`pb-3 text-xs font-semibold border-b-2 transition-colors inline-flex items-center gap-1.5 ${
            tab === 'premium'
              ? 'border-white text-white'
              : 'border-transparent text-neutral-500 hover:text-neutral-300'
          }`}
        >
          <Crown className="w-3.5 h-3.5" />
          <span>Premium Plans</span>
        </button>
        <button
          type="button"
          onClick={() => setTab('verified')}
          className={`pb-3 text-xs font-semibold border-b-2 transition-colors inline-flex items-center gap-1.5 ${
            tab === 'verified'
              ? 'border-white text-white'
              : 'border-transparent text-neutral-500 hover:text-neutral-300'
          }`}
        >
          <BadgeCheck className="w-3.5 h-3.5 text-sky-400" />
          <span>Get Verified</span>
        </button>
      </div>

      <div className="px-4 py-5 sm:px-5 pb-12 space-y-6">
        {!authUser && (
          <div className="rounded-xl border border-neutral-800 bg-neutral-950 p-5 text-center space-y-3">
            <p className="text-sm font-medium text-white">Sign in to apply</p>
            <p className="text-xs text-neutral-400">
              Sign in under Settings → Account to submit a Premium or Verification application.
            </p>
            {onGoAccount && (
              <button
                type="button"
                onClick={onGoAccount}
                className="min-h-[40px] px-4 rounded-lg bg-white text-black text-xs font-semibold hover:bg-neutral-200"
              >
                Open Account
              </button>
            )}
          </div>
        )}

        {tab === 'premium' ? (
          <>
            {/* Active Membership Banner */}
            {premiumActive && (
              <div className="rounded-xl border border-amber-400/35 bg-amber-950/20 p-4 space-y-1.5">
                <div className="flex items-center gap-2 text-sm font-semibold text-amber-300">
                  <Crown className="w-4 h-4" />
                  <span>Premium Membership Active</span>
                </div>
                <p className="text-xs text-neutral-300">
                  Plan:{' '}
                  <strong>
                    {PLAN_META[(myMembership?.plan || myBadge?.premiumPlan || 'monthly') as PremiumPlanId]?.name}
                  </strong>
                  {(myMembership?.expiresAt || myBadge?.premiumExpiresAt) ? (
                    <>
                      {' '}
                      · Expires{' '}
                      {new Date(
                        (myMembership?.expiresAt || myBadge?.premiumExpiresAt) as number,
                      ).toLocaleDateString()}
                    </>
                  ) : null}
                </p>
              </div>
            )}

            {/* Pricing Grid */}
            <div className="space-y-3">
              <h2 className="text-sm font-semibold text-white">Choose Your Plan</h2>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                {(['monthly', 'six_months', 'yearly'] as PremiumPlanId[]).map((planId) => {
                  const meta = PLAN_META[planId];
                  const price = getPlanPrice(platformConfig, planId);
                  const isSelected = selectedPlan === planId;
                  return (
                    <button
                      key={planId}
                      type="button"
                      onClick={() => setSelectedPlan(planId)}
                      className={`text-left rounded-xl border p-4 space-y-2 transition-colors ${
                        isSelected
                          ? 'border-white bg-neutral-950'
                          : 'border-neutral-800 bg-black hover:border-neutral-700'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-neutral-300">{meta.name}</span>
                        {planId === 'yearly' && (
                          <span className="text-[10px] font-semibold text-amber-300 uppercase tracking-wider">
                            Best Value
                          </span>
                        )}
                      </div>
                      <div className="text-2xl font-bold text-white tabular-nums">${price}</div>
                      <div className="text-xs text-neutral-500">{meta.durationLabel}</div>
                      <div
                        className={`pt-2 text-xs font-semibold ${
                          isSelected ? 'text-white' : 'text-neutral-400'
                        }`}
                      >
                        {isSelected ? 'Selected for application' : 'Apply for Premium →'}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Benefits */}
            <div className="rounded-xl border border-neutral-800 bg-neutral-950 p-4 space-y-3">
              <h3 className="text-sm font-semibold text-white">Premium Benefits</h3>
              <ul className="space-y-2">
                {platformConfig.benefits.map((benefit, idx) => (
                  <li key={idx} className="flex items-start gap-2.5 text-xs text-neutral-300">
                    <Check className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                    <span className="leading-relaxed">{benefit}</span>
                  </li>
                ))}
              </ul>
              <p className="text-[11px] text-neutral-500 pt-1">
                Benefits activate only after the Super Admin reviews and approves your payment.
              </p>
            </div>

            {/* Exclusive Profile Theme Selector (Active Premium Only) */}
            {authUser && premiumActive && (
              <div className="rounded-xl border border-neutral-800 bg-neutral-950 p-4 space-y-3">
                <div className="flex items-center gap-2 text-sm font-semibold text-white">
                  <Palette className="w-4 h-4 text-amber-400" />
                  <span>Exclusive Profile Themes</span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {PROFILE_THEMES.map((theme) => (
                    <button
                      key={theme.id}
                      type="button"
                      disabled={savingTheme !== null}
                      onClick={() => void handleSelectTheme(theme.id)}
                      className={`min-h-[42px] px-3 py-2 rounded-lg border ${theme.borderClass} bg-gradient-to-r ${theme.headerAccentClass} text-left text-xs font-medium text-white hover:opacity-90 transition-opacity flex items-center justify-between`}
                    >
                      <span>{theme.label}</span>
                      {savingTheme === theme.id && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                    </button>
                  ))}
                </div>
                {themeNotice && <p className="text-xs text-emerald-300">{themeNotice}</p>}
              </div>
            )}

            {/* Application Form */}
            {authUser && (
              <form
                onSubmit={(e) => void handleSubmitPremium(e)}
                className="rounded-xl border border-neutral-800 bg-neutral-950 p-4 sm:p-5 space-y-4"
              >
                <div className="space-y-1">
                  <h3 className="text-sm font-semibold text-white">
                    Apply for {PLAN_META[selectedPlan].name} Premium (${getPlanPrice(platformConfig, selectedPlan)})
                  </h3>
                  <p className="text-xs text-neutral-400 leading-relaxed">
                    {platformConfig.paymentMethodsText}
                  </p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                  <div className="rounded-lg border border-neutral-900 bg-black px-3 py-2">
                    <span className="text-neutral-500 block">User ID</span>
                    <span className="text-neutral-200 font-mono truncate block">{authUser.uid}</span>
                  </div>
                  <div className="rounded-lg border border-neutral-900 bg-black px-3 py-2">
                    <span className="text-neutral-500 block">Username</span>
                    <span className="text-neutral-200">@{profile?.username || 'member'}</span>
                  </div>
                  <div className="rounded-lg border border-neutral-900 bg-black px-3 py-2 sm:col-span-2">
                    <span className="text-neutral-500 block">Email</span>
                    <span className="text-neutral-200">{authUser.email}</span>
                  </div>
                </div>

                <label className="block space-y-1.5 text-xs text-neutral-400">
                  <span>Payment Method</span>
                  <input
                    type="text"
                    value={paymentMethod}
                    onChange={(e) => setPaymentMethod(e.target.value.slice(0, 80))}
                    placeholder="e.g. Bank Transfer, bKash, Nagad, PayPal"
                    className="w-full min-h-[42px] px-3 rounded-lg bg-black border border-neutral-800 text-sm text-white placeholder:text-neutral-600 focus:outline-none focus:border-neutral-600"
                  />
                </label>

                <label className="block space-y-1.5 text-xs text-neutral-400">
                  <span>Transaction ID / Payment Reference</span>
                  <input
                    type="text"
                    value={transactionId}
                    onChange={(e) => setTransactionId(e.target.value.slice(0, 140))}
                    placeholder="Enter reference ID only (never card numbers or passwords)"
                    className="w-full min-h-[42px] px-3 rounded-lg bg-black border border-neutral-800 text-sm text-white placeholder:text-neutral-600 focus:outline-none focus:border-neutral-600 font-mono"
                  />
                </label>

                <div className="space-y-1.5">
                  <input
                    ref={premFileRef}
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    className="hidden"
                    onChange={(e) => handleScreenshotPick(e, setScreenshotFile, setPremError)}
                  />
                  <button
                    type="button"
                    onClick={() => premFileRef.current?.click()}
                    className="min-h-[40px] inline-flex items-center gap-2 px-3.5 rounded-lg border border-neutral-800 bg-black text-xs font-medium text-neutral-300 hover:bg-neutral-900"
                  >
                    <ImageIcon className="w-4 h-4" />
                    <span>
                      {screenshotFile
                        ? `Screenshot: ${screenshotFile.name}`
                        : 'Optional Payment Screenshot'}
                    </span>
                  </button>
                </div>

                {premError && (
                  <p role="alert" className="text-xs text-rose-300 bg-rose-950/30 border border-rose-500/30 rounded-lg px-3 py-2">
                    {premError}
                  </p>
                )}
                {premSuccess && (
                  <p role="status" className="text-xs text-emerald-200 bg-emerald-950/30 border border-emerald-500/30 rounded-lg px-3 py-2">
                    {premSuccess}
                  </p>
                )}

                <button
                  type="submit"
                  disabled={submittingPrem}
                  className="w-full sm:w-auto min-h-[42px] inline-flex items-center justify-center gap-2 px-6 rounded-lg bg-white text-black text-xs font-semibold hover:bg-neutral-200 disabled:opacity-50"
                >
                  {submittingPrem && <Loader2 className="w-4 h-4 animate-spin" />}
                  <span>Apply for Premium</span>
                </button>
              </form>
            )}

            {/* Application History */}
            {authUser && premApps.length > 0 && (
              <div className="space-y-2.5">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-neutral-500">
                  Your Premium Applications
                </h3>
                <div className="space-y-2">
                  {premApps.map((app) => (
                    <div
                      key={app.id}
                      className="rounded-xl border border-neutral-900 bg-neutral-950 px-4 py-3 space-y-1 text-xs"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-white">
                          {PLAN_META[app.plan].name} · ${app.amountUsd}
                        </span>
                        {statusChip(app.status)}
                      </div>
                      <div className="text-neutral-400">
                        Ref: <span className="font-mono text-neutral-300">{app.transactionId}</span> ·{' '}
                        {new Date(app.createdAt).toLocaleDateString()}
                      </div>
                      {app.status === 'rejected' && app.rejectReason && (
                        <div className="text-rose-300 pt-0.5">Reason: {app.rejectReason}</div>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </>
        ) : (
          <>
            {/* Paid Verification Badge Info */}
            <div className="rounded-xl border border-neutral-800 bg-neutral-950 p-4 space-y-2.5">
              <div className="flex items-center gap-2 text-sm font-semibold text-white">
                <BadgeCheck className="w-4 h-4 text-sky-400" />
                <span>Platform Verification Badge</span>
                {badgeVerified && (
                  <span className="text-[11px] font-medium text-emerald-400 ml-auto">Active</span>
                )}
              </div>
              <p className="text-xs text-neutral-300 leading-relaxed">
                {platformConfig.verificationSettings.requirements}
              </p>
              <p className="text-xs text-amber-200/90 bg-amber-950/25 border border-amber-500/25 rounded-lg px-3 py-2 leading-relaxed">
                <strong>Important Disclosure:</strong>{' '}
                {platformConfig.verificationSettings.policyText}
              </p>
              <div className="text-xs text-neutral-400 pt-1">
                Verification Fee:{' '}
                <span className="text-white font-semibold tabular-nums">
                  ${platformConfig.verificationSettings.feeUsd}
                </span>
              </div>
            </div>

            {/* Verification Application Form */}
            {authUser && !badgeVerified && (
              <form
                onSubmit={(e) => void handleSubmitVerification(e)}
                className="rounded-xl border border-neutral-800 bg-neutral-950 p-4 sm:p-5 space-y-4"
              >
                <h3 className="text-sm font-semibold text-white">Apply for Verification Badge</h3>

                <label className="block space-y-1.5 text-xs text-neutral-400">
                  <span>Payment Method</span>
                  <input
                    type="text"
                    value={verPaymentMethod}
                    onChange={(e) => setVerPaymentMethod(e.target.value.slice(0, 80))}
                    placeholder="e.g. Bank Transfer, bKash, Nagad, PayPal"
                    className="w-full min-h-[42px] px-3 rounded-lg bg-black border border-neutral-800 text-sm text-white placeholder:text-neutral-600 focus:outline-none focus:border-neutral-600"
                  />
                </label>

                <label className="block space-y-1.5 text-xs text-neutral-400">
                  <span>Transaction ID / Payment Reference</span>
                  <input
                    type="text"
                    value={verTxId}
                    onChange={(e) => setVerTxId(e.target.value.slice(0, 140))}
                    placeholder="Reference ID only (never card numbers or passwords)"
                    className="w-full min-h-[42px] px-3 rounded-lg bg-black border border-neutral-800 text-sm text-white placeholder:text-neutral-600 focus:outline-none focus:border-neutral-600 font-mono"
                  />
                </label>

                <label className="block space-y-1.5 text-xs text-neutral-400">
                  <span>Profile / Account Note (optional)</span>
                  <textarea
                    value={verNote}
                    onChange={(e) => setVerNote(e.target.value.slice(0, 500))}
                    rows={2}
                    placeholder="Share anything helpful for the reviewer…"
                    className="w-full px-3 py-2 rounded-lg bg-black border border-neutral-800 text-sm text-white placeholder:text-neutral-600 focus:outline-none focus:border-neutral-600 resize-y"
                  />
                </label>

                <div>
                  <input
                    ref={verFileRef}
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    className="hidden"
                    onChange={(e) => handleScreenshotPick(e, setVerFile, setVerError)}
                  />
                  <button
                    type="button"
                    onClick={() => verFileRef.current?.click()}
                    className="min-h-[40px] inline-flex items-center gap-2 px-3.5 rounded-lg border border-neutral-800 bg-black text-xs font-medium text-neutral-300 hover:bg-neutral-900"
                  >
                    <ImageIcon className="w-4 h-4" />
                    <span>{verFile ? `Screenshot: ${verFile.name}` : 'Optional Payment Screenshot'}</span>
                  </button>
                </div>

                {verError && (
                  <p role="alert" className="text-xs text-rose-300 bg-rose-950/30 border border-rose-500/30 rounded-lg px-3 py-2">
                    {verError}
                  </p>
                )}
                {verSuccess && (
                  <p role="status" className="text-xs text-emerald-200 bg-emerald-950/30 border border-emerald-500/30 rounded-lg px-3 py-2">
                    {verSuccess}
                  </p>
                )}

                <button
                  type="submit"
                  disabled={submittingVer || !platformConfig.verificationSettings.enabled}
                  className="w-full sm:w-auto min-h-[42px] inline-flex items-center justify-center gap-2 px-6 rounded-lg bg-white text-black text-xs font-semibold hover:bg-neutral-200 disabled:opacity-50"
                >
                  {submittingVer && <Loader2 className="w-4 h-4 animate-spin" />}
                  <span>Submit Verification Application</span>
                </button>
              </form>
            )}

            {/* Verification History */}
            {authUser && verApps.length > 0 && (
              <div className="space-y-2.5">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-neutral-500">
                  Your Verification Applications
                </h3>
                <div className="space-y-2">
                  {verApps.map((app) => (
                    <div
                      key={app.id}
                      className="rounded-xl border border-neutral-900 bg-neutral-950 px-4 py-3 space-y-1 text-xs"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-white">Verification Badge</span>
                        {statusChip(app.status)}
                      </div>
                      <div className="text-neutral-400">
                        Ref: <span className="font-mono text-neutral-300">{app.transactionId}</span> ·{' '}
                        {new Date(app.createdAt).toLocaleDateString()}
                      </div>
                      {app.status === 'rejected' && app.rejectReason && (
                        <div className="text-rose-300 pt-0.5">Reason: {app.rejectReason}</div>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
};
