import React, { useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Eye,
  EyeOff,
  Loader2,
  Mail,
} from 'lucide-react';
import brandMarkImg from '../assets/images/spiderman_brand_mark_1797947431196.jpg';
import heroBannerImg from '../assets/images/spiderman_hero_banner_1797947433109.jpg';
import { useLocalApp } from '../contexts/LocalAppContext.tsx';
import {
  MAX_DISPLAY_NAME_LEN,
  MAX_USERNAME_LEN,
  loginSchema,
  resetEmailSchema,
  signupSchema,
} from '../lib/validation.ts';
import { PWAInstallButton } from './PWAInstallButton.tsx';

type AuthMode = 'login' | 'signup' | 'forgot';

export const SignInScreen: React.FC = () => {
  const {
    isAuthConfigured,
    authBusy,
    authError,
    authNotice,
    signInWithEmail,
    registerAccount,
    requestPasswordReset,
    clearAuthError,
    clearAuthNotice,
    enterApp,
  } = useLocalApp();

  const [mode, setMode] = useState<AuthMode>('login');
  const [localError, setLocalError] = useState<string | null>(null);

  // Login fields
  const [loginEmail, setLoginEmail] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [showLoginPassword, setShowLoginPassword] = useState(false);

  // Sign up fields
  const [fullName, setFullName] = useState('');
  const [username, setUsername] = useState('');
  const [signupEmail, setSignupEmail] = useState('');
  const [signupPassword, setSignupPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showSignupPassword, setShowSignupPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);

  // Forgot password field
  const [resetEmail, setResetEmail] = useState('');

  const switchMode = (nextMode: AuthMode) => {
    setLocalError(null);
    clearAuthError();
    clearAuthNotice();
    if (nextMode === 'forgot' && !resetEmail && loginEmail) {
      setResetEmail(loginEmail);
    }
    if (nextMode === 'login' && !loginEmail && resetEmail) {
      setLoginEmail(resetEmail);
    }
    setMode(nextMode);
  };

  const handleLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLocalError(null);
    clearAuthError();
    clearAuthNotice();

    const parsed = loginSchema.safeParse({
      email: loginEmail,
      password: loginPassword,
    });
    if (!parsed.success) {
      setLocalError(parsed.error.issues[0]?.message || 'Check your email and password.');
      return;
    }

    await signInWithEmail(parsed.data.email, parsed.data.password);
  };

  const handleSignupSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLocalError(null);
    clearAuthError();
    clearAuthNotice();

    const parsed = signupSchema.safeParse({
      fullName,
      username,
      email: signupEmail,
      password: signupPassword,
      confirmPassword,
    });
    if (!parsed.success) {
      setLocalError(parsed.error.issues[0]?.message || 'Check all required fields.');
      return;
    }

    await registerAccount({
      fullName: parsed.data.fullName,
      username: parsed.data.username,
      email: parsed.data.email,
      password: parsed.data.password,
    });
  };

  const handleResetSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLocalError(null);
    clearAuthError();
    clearAuthNotice();

    const parsed = resetEmailSchema.safeParse({ email: resetEmail });
    if (!parsed.success) {
      setLocalError(parsed.error.issues[0]?.message || 'Enter a valid email address.');
      return;
    }

    await requestPasswordReset(parsed.data.email);
  };

  const activeError = localError || authError;

  return (
    <div className="min-h-dvh bg-black text-white flex flex-col overflow-x-clip">
      {/* Minimal app header */}
      <header className="h-14 px-4 sm:px-5 border-b border-neutral-900 bg-black flex items-center justify-between gap-4 shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <img
            src={brandMarkImg}
            alt="SPIDERMAN"
            className="w-7 h-7 rounded-lg border border-neutral-800 object-cover shrink-0"
          />
          <span className="font-display text-sm sm:text-base font-bold tracking-[0.14em] text-white whitespace-nowrap shrink-0">
            SPIDERMAN
          </span>
        </div>

        <button
          type="button"
          onClick={() => switchMode(mode === 'login' ? 'signup' : 'login')}
          disabled={authBusy}
          className="min-h-[36px] px-4 py-1.5 text-xs font-semibold bg-white text-black rounded-lg hover:bg-neutral-200 disabled:opacity-60 transition-colors whitespace-nowrap shrink-0"
        >
          {mode === 'login' ? 'Create account' : 'Login'}
        </button>
      </header>

      {/* Main Auth Layout */}
      <main className="flex-1 grid lg:grid-cols-12 items-stretch">
        <div className="lg:col-span-6 px-5 py-8 sm:px-8 lg:px-14 lg:py-12 flex flex-col justify-center gap-6 w-full max-w-xl mx-auto lg:mx-0">
          <div className="space-y-2.5">
            <h1 className="font-display text-3xl sm:text-4xl font-semibold tracking-tight leading-[1.1] text-white">
              {mode === 'login'
                ? 'Share photos and stay close to friends.'
                : mode === 'signup'
                  ? 'Create your account'
                  : 'Reset your password'}
            </h1>
            <p className="text-sm sm:text-base text-neutral-400 leading-relaxed max-w-md">
              {mode === 'login'
                ? 'Sign in with your email and password to access posts, friends, and private messaging.'
                : mode === 'signup'
                  ? 'Join with your email address to share photos, add friends, and chat across devices.'
                  : 'Enter your email address and we will send you a password reset link.'}
            </p>
          </div>

          {activeError && (
            <div
              role="alert"
              className="border border-rose-500/40 bg-rose-950/30 rounded-xl px-4 py-3 text-xs text-rose-200 leading-relaxed flex items-start justify-between gap-3"
            >
              <span>{activeError}</span>
              <button
                type="button"
                onClick={() => {
                  setLocalError(null);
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
              className="border border-emerald-500/40 bg-emerald-950/30 rounded-xl px-4 py-3 text-xs text-emerald-200 leading-relaxed flex items-start justify-between gap-3"
            >
              <div className="flex items-start gap-2 min-w-0">
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-300" />
                <span>{authNotice}</span>
              </div>
              <button
                type="button"
                onClick={clearAuthNotice}
                className="text-emerald-300 hover:text-white underline shrink-0"
              >
                Dismiss
              </button>
            </div>
          )}

          {/* Login Form */}
          {mode === 'login' && (
            <form
              onSubmit={(e) => void handleLoginSubmit(e)}
              noValidate
              className="border border-neutral-900 bg-neutral-950 rounded-2xl p-4 sm:p-5 space-y-4"
            >
              <label className="block space-y-1.5 text-xs text-neutral-400">
                <span>Email Address</span>
                <input
                  type="email"
                  autoComplete="email"
                  value={loginEmail}
                  onChange={(e) => {
                    setLoginEmail(e.target.value);
                    if (localError) setLocalError(null);
                  }}
                  placeholder="you@example.com"
                  className="w-full min-h-[44px] bg-black border border-neutral-800 rounded-xl px-3.5 text-sm text-white placeholder:text-neutral-600 focus:outline-none focus:border-neutral-600"
                />
              </label>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <label htmlFor="login-password" className="text-neutral-400">
                    Password
                  </label>
                  <button
                    type="button"
                    onClick={() => switchMode('forgot')}
                    className="text-neutral-400 hover:text-white underline underline-offset-2 transition-colors"
                  >
                    Forgot Password?
                  </button>
                </div>
                <div className="relative">
                  <input
                    id="login-password"
                    type={showLoginPassword ? 'text' : 'password'}
                    autoComplete="current-password"
                    value={loginPassword}
                    onChange={(e) => {
                      setLoginPassword(e.target.value);
                      if (localError) setLocalError(null);
                    }}
                    placeholder="Enter your password"
                    className="w-full min-h-[44px] bg-black border border-neutral-800 rounded-xl pl-3.5 pr-11 text-sm text-white placeholder:text-neutral-600 focus:outline-none focus:border-neutral-600"
                  />
                  <button
                    type="button"
                    onClick={() => setShowLoginPassword((prev) => !prev)}
                    aria-label={showLoginPassword ? 'Hide password' : 'Show password'}
                    className="absolute right-2 top-1/2 -translate-y-1/2 p-2 text-neutral-400 hover:text-white rounded-lg transition-colors"
                  >
                    {showLoginPassword ? (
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
                className="w-full min-h-[46px] inline-flex items-center justify-center gap-2 px-5 py-2.5 text-sm font-semibold bg-white text-black rounded-xl hover:bg-neutral-200 active:scale-[0.99] disabled:opacity-60 transition-all"
              >
                {authBusy ? (
                  <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                ) : null}
                <span>{authBusy ? 'Signing in…' : 'Login'}</span>
                {!authBusy && <ArrowRight className="w-4 h-4 shrink-0" />}
              </button>

              <div className="pt-1 text-center text-xs text-neutral-400">
                Don&apos;t have an account?{' '}
                <button
                  type="button"
                  onClick={() => switchMode('signup')}
                  className="text-white font-medium hover:underline underline-offset-2"
                >
                  Create New Account
                </button>
              </div>
            </form>
          )}

          {/* Sign Up Form */}
          {mode === 'signup' && (
            <form
              onSubmit={(e) => void handleSignupSubmit(e)}
              noValidate
              className="border border-neutral-900 bg-neutral-950 rounded-2xl p-4 sm:p-5 space-y-3.5"
            >
              <div className="grid sm:grid-cols-2 gap-3.5">
                <label className="block space-y-1.5 text-xs text-neutral-400">
                  <span>Full Name</span>
                  <input
                    type="text"
                    autoComplete="name"
                    maxLength={MAX_DISPLAY_NAME_LEN}
                    value={fullName}
                    onChange={(e) => {
                      setFullName(e.target.value);
                      if (localError) setLocalError(null);
                    }}
                    placeholder="Your name"
                    className="w-full min-h-[44px] bg-black border border-neutral-800 rounded-xl px-3.5 text-sm text-white placeholder:text-neutral-600 focus:outline-none focus:border-neutral-600"
                  />
                </label>

                <label className="block space-y-1.5 text-xs text-neutral-400">
                  <span>Username</span>
                  <div className="relative">
                    <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-sm text-neutral-500 pointer-events-none">
                      @
                    </span>
                    <input
                      type="text"
                      autoComplete="username"
                      autoCapitalize="none"
                      autoCorrect="off"
                      maxLength={MAX_USERNAME_LEN}
                      value={username}
                      onChange={(e) => {
                        setUsername(
                          e.target.value
                            .toLowerCase()
                            .replace(/[^a-z0-9_]/g, '')
                            .slice(0, MAX_USERNAME_LEN),
                        );
                        if (localError) setLocalError(null);
                      }}
                      placeholder="username"
                      className="w-full min-h-[44px] bg-black border border-neutral-800 rounded-xl pl-8 pr-3.5 text-sm text-white placeholder:text-neutral-600 focus:outline-none focus:border-neutral-600"
                    />
                  </div>
                </label>
              </div>

              <label className="block space-y-1.5 text-xs text-neutral-400">
                <span>Email Address</span>
                <input
                  type="email"
                  autoComplete="email"
                  value={signupEmail}
                  onChange={(e) => {
                    setSignupEmail(e.target.value);
                    if (localError) setLocalError(null);
                  }}
                  placeholder="you@example.com"
                  className="w-full min-h-[44px] bg-black border border-neutral-800 rounded-xl px-3.5 text-sm text-white placeholder:text-neutral-600 focus:outline-none focus:border-neutral-600"
                />
              </label>

              <div className="space-y-1.5">
                <label htmlFor="signup-password" className="block text-xs text-neutral-400">
                  Password
                </label>
                <div className="relative">
                  <input
                    id="signup-password"
                    type={showSignupPassword ? 'text' : 'password'}
                    autoComplete="new-password"
                    value={signupPassword}
                    onChange={(e) => {
                      setSignupPassword(e.target.value);
                      if (localError) setLocalError(null);
                    }}
                    placeholder="At least 8 characters"
                    className="w-full min-h-[44px] bg-black border border-neutral-800 rounded-xl pl-3.5 pr-11 text-sm text-white placeholder:text-neutral-600 focus:outline-none focus:border-neutral-600"
                  />
                  <button
                    type="button"
                    onClick={() => setShowSignupPassword((prev) => !prev)}
                    aria-label={showSignupPassword ? 'Hide password' : 'Show password'}
                    className="absolute right-2 top-1/2 -translate-y-1/2 p-2 text-neutral-400 hover:text-white rounded-lg transition-colors"
                  >
                    {showSignupPassword ? (
                      <EyeOff className="w-4 h-4" />
                    ) : (
                      <Eye className="w-4 h-4" />
                    )}
                  </button>
                </div>
                <p className="text-[11px] text-neutral-500">
                  Use at least 8 characters with a letter and a number.
                </p>
              </div>

              <div className="space-y-1.5">
                <label htmlFor="signup-confirm-password" className="block text-xs text-neutral-400">
                  Confirm Password
                </label>
                <div className="relative">
                  <input
                    id="signup-confirm-password"
                    type={showConfirmPassword ? 'text' : 'password'}
                    autoComplete="new-password"
                    value={confirmPassword}
                    onChange={(e) => {
                      setConfirmPassword(e.target.value);
                      if (localError) setLocalError(null);
                    }}
                    placeholder="Re-enter your password"
                    className="w-full min-h-[44px] bg-black border border-neutral-800 rounded-xl pl-3.5 pr-11 text-sm text-white placeholder:text-neutral-600 focus:outline-none focus:border-neutral-600"
                  />
                  <button
                    type="button"
                    onClick={() => setShowConfirmPassword((prev) => !prev)}
                    aria-label={showConfirmPassword ? 'Hide confirm password' : 'Show confirm password'}
                    className="absolute right-2 top-1/2 -translate-y-1/2 p-2 text-neutral-400 hover:text-white rounded-lg transition-colors"
                  >
                    {showConfirmPassword ? (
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
                className="w-full min-h-[46px] inline-flex items-center justify-center gap-2 px-5 py-2.5 text-sm font-semibold bg-white text-black rounded-xl hover:bg-neutral-200 active:scale-[0.99] disabled:opacity-60 transition-all"
              >
                {authBusy ? (
                  <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                ) : null}
                <span>{authBusy ? 'Creating account…' : 'Create Account'}</span>
              </button>

              <div className="pt-1 text-center text-xs text-neutral-400">
                Already have an account?{' '}
                <button
                  type="button"
                  onClick={() => switchMode('login')}
                  className="text-white font-medium hover:underline underline-offset-2"
                >
                  Login
                </button>
              </div>
            </form>
          )}

          {/* Forgot Password Form */}
          {mode === 'forgot' && (
            <form
              onSubmit={(e) => void handleResetSubmit(e)}
              noValidate
              className="border border-neutral-900 bg-neutral-950 rounded-2xl p-4 sm:p-5 space-y-4"
            >
              <label className="block space-y-1.5 text-xs text-neutral-400">
                <span>Email Address</span>
                <div className="relative">
                  <Mail className="w-4 h-4 text-neutral-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="email"
                    autoComplete="email"
                    value={resetEmail}
                    onChange={(e) => {
                      setResetEmail(e.target.value);
                      if (localError) setLocalError(null);
                    }}
                    placeholder="you@example.com"
                    className="w-full min-h-[44px] bg-black border border-neutral-800 rounded-xl pl-10 pr-3.5 text-sm text-white placeholder:text-neutral-600 focus:outline-none focus:border-neutral-600"
                  />
                </div>
              </label>

              <button
                type="submit"
                disabled={authBusy}
                className="w-full min-h-[46px] inline-flex items-center justify-center gap-2 px-5 py-2.5 text-sm font-semibold bg-white text-black rounded-xl hover:bg-neutral-200 active:scale-[0.99] disabled:opacity-60 transition-all"
              >
                {authBusy ? (
                  <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                ) : null}
                <span>{authBusy ? 'Sending reset link…' : 'Send Reset Link'}</span>
              </button>

              <div className="pt-1 text-center">
                <button
                  type="button"
                  onClick={() => switchMode('login')}
                  className="inline-flex items-center gap-1.5 text-xs text-neutral-400 hover:text-white transition-colors"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  <span>Back to Login</span>
                </button>
              </div>
            </form>
          )}

          {!isAuthConfigured && (
            <p className="text-xs text-neutral-500 leading-relaxed max-w-md">
              Connect your Firebase project configuration in <code className="text-neutral-300">.env</code> to enable email and password authentication.
            </p>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-neutral-900">
            <button
              type="button"
              onClick={enterApp}
              className="text-xs font-medium text-neutral-400 hover:text-white transition-colors underline underline-offset-4"
            >
              Continue without signing in
            </button>
            <PWAInstallButton compact />
          </div>
        </div>

        <div className="lg:col-span-6 relative min-h-[220px] lg:min-h-full bg-black border-t lg:border-t-0 lg:border-l border-neutral-900">
          <img
            src={heroBannerImg}
            alt="Obsidian skyline at night"
            className="absolute inset-0 w-full h-full object-cover opacity-85"
          />
          <div className="absolute inset-0 bg-gradient-to-r from-black via-black/40 to-transparent hidden lg:block" />
          <div className="absolute inset-0 bg-gradient-to-t from-black via-transparent to-black/30 lg:hidden" />
        </div>
      </main>
    </div>
  );
};
