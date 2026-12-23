import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Eye,
  EyeOff,
  Loader2,
  Music2,
  Pencil,
  RefreshCw,
  Trash2,
  XCircle,
} from 'lucide-react';
import {
  fetchAdminMusicConfig,
  getProviderDisplayName,
  removeAdminMusicConfig,
  saveAdminMusicConfig,
  testAdminMusicConnection,
} from '../lib/musicApi.ts';
import type { MusicConfigStatus, MusicProviderId } from '../lib/types.ts';

interface MusicApiSettingsPanelProps {
  onStatusChanged?: (status: MusicConfigStatus) => void;
}

export const MusicApiSettingsPanel: React.FC<MusicApiSettingsPanelProps> = ({
  onStatusChanged,
}) => {
  const [status, setStatus] = useState<MusicConfigStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [provider, setProvider] = useState<MusicProviderId>('jamendo');
  const [apiKeyInput, setApiKeyInput] = useState('');
  const [showKey, setShowKey] = useState(false);
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const loadConfig = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const cfg = await fetchAdminMusicConfig();
      setStatus(cfg);
      if (cfg.provider) setProvider(cfg.provider);
      // Only auto-open the setup form when not yet configured or when there's an error to fix
      setEditing(!cfg.configured || (!cfg.connected && !cfg.envOverrideActive));
      onStatusChanged?.(cfg);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load Music API configuration.');
    } finally {
      setLoading(false);
    }
  }, [onStatusChanged]);

  useEffect(() => {
    void loadConfig();
  }, [loadConfig]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);

    const trimmedKey = apiKeyInput.trim();
    if (provider === 'jamendo' && !trimmedKey && status?.provider !== 'jamendo') {
      setError('Enter your Jamendo Client ID from devportal.jamendo.com.');
      return;
    }

    setSaving(true);
    try {
      const res = await saveAdminMusicConfig({ provider, apiKey: trimmedKey });
      setApiKeyInput('');
      setShowKey(false);
      setStatus(res);
      setEditing(false);
      onStatusChanged?.(res);
      const persistNote = res.persistent
        ? 'Encrypted and saved permanently on the server.'
        : 'Active in server memory for this session. Set MUSIC_CONFIG_ENCRYPTION_KEY (16+ chars) or MUSIC_PROVIDER / MUSIC_API_KEY in server environment settings to persist across restarts.';
      setNotice(
        `One-time setup complete. ${getProviderDisplayName(res.provider)} is now active for the entire website (${res.sampleTrackCount ?? 0} sample tracks verified). ${persistNote}`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save Music API configuration.');
    } finally {
      setSaving(false);
    }
  };

  const handleTest = async () => {
    setError(null);
    setNotice(null);
    setTesting(true);
    try {
      const candidate =
        editing && apiKeyInput.trim() ? { provider, apiKey: apiKeyInput.trim() } : undefined;
      const res = await testAdminMusicConnection(candidate);
      setNotice(
        `Connection verified with ${getProviderDisplayName(res.provider)} (${res.sampleTrackCount} tracks loaded).`,
      );
      if (!candidate) {
        await loadConfig();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Connection test failed.');
      if (!editing || !apiKeyInput.trim()) {
        await loadConfig();
      }
    } finally {
      setTesting(false);
    }
  };

  const handleRemove = async () => {
    setError(null);
    setNotice(null);
    setRemoving(true);
    try {
      const res = await removeAdminMusicConfig();
      setConfirmRemove(false);
      setApiKeyInput('');
      setNotice(res.note);
      await loadConfig();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to remove configuration.');
    } finally {
      setRemoving(false);
    }
  };

  if (loading) {
    return (
      <div className="py-12 flex items-center justify-center gap-2 text-xs text-neutral-500">
        <Loader2 className="w-4 h-4 animate-spin" />
        Loading Music API settings…
      </div>
    );
  }

  const isHealthy = Boolean(status?.configured && status.connected && !status.lastError);
  const isEnvManaged = Boolean(status?.source === 'env' || status?.envOverrideActive);

  return (
    <div className="space-y-4">
      {/* One-Time Connection Status Card */}
      <div className="rounded-xl border border-neutral-800 bg-neutral-950 p-4 space-y-3">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <Music2 className="w-4 h-4 text-neutral-300 shrink-0" />
            <span className="text-sm font-semibold text-white truncate">
              {status?.configured
                ? getProviderDisplayName(status.provider)
                : 'Music API Not Configured'}
            </span>
          </div>
          {isHealthy ? (
            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-400 shrink-0">
              <CheckCircle2 className="w-3.5 h-3.5" />
              Active
            </span>
          ) : status?.configured ? (
            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-amber-400 shrink-0">
              <AlertTriangle className="w-3.5 h-3.5" />
              Attention Needed
            </span>
          ) : (
            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-neutral-400 shrink-0">
              <XCircle className="w-3.5 h-3.5" />
              Setup Required
            </span>
          )}
        </div>

        <div className="text-xs text-neutral-400 space-y-1.5">
          {status?.configured ? (
            <>
              <p className="leading-relaxed">
                {isHealthy
                  ? 'Configured once and active across the entire SPIDERMAN website. Users can search, preview, and attach music to text and photo posts without connecting any additional accounts or API keys.'
                  : 'The configured music provider reported an error. This message is visible only to the administrator.'}
              </p>
              <div className="pt-1 space-y-1">
                <div>
                  API key:{' '}
                  <span className="text-neutral-200 font-mono">
                    {status.keyPreview || 'Not required for Audius'}
                  </span>
                </div>
                <div>
                  Configuration source:{' '}
                  <span className="text-neutral-200">
                    {isEnvManaged
                      ? 'Server environment variables (MUSIC_PROVIDER / MUSIC_API_KEY)'
                      : status.persistent
                        ? 'Encrypted server storage'
                        : 'Server memory (temporary until restart)'}
                  </span>
                </div>
                {status.lastTestedAt && (
                  <div>
                    Last verified:{' '}
                    <span className="text-neutral-200">
                      {new Date(status.lastTestedAt).toLocaleString()}
                    </span>
                  </div>
                )}
              </div>
            </>
          ) : (
            <p className="leading-relaxed">
              Configure one music API provider once for the entire website. Credentials stay strictly
              on the server and are never exposed in frontend code or public Firebase data.
            </p>
          )}
        </div>

        {/* Admin-Only Provider Error Banner */}
        {status?.lastError && (
          <div
            role="alert"
            className="rounded-lg border border-rose-500/40 bg-rose-950/30 px-3 py-2.5 text-xs text-rose-200 space-y-1 break-words"
          >
            <div className="font-semibold text-rose-300">Administrator Error Details</div>
            <p className="leading-relaxed">{status.lastError}</p>
            {isEnvManaged && (
              <p className="text-[11px] text-rose-200/80">
                Update <code className="text-white">MUSIC_PROVIDER</code> and{' '}
                <code className="text-white">MUSIC_API_KEY</code> in your server environment
                settings, then restart the server.
              </p>
            )}
          </div>
        )}

        {/* Quick Actions when already configured */}
        {status?.configured && (
          <div className="flex flex-wrap items-center gap-2 pt-1">
            <button
              type="button"
              onClick={() => void handleTest()}
              disabled={testing || saving || removing}
              className="min-h-[38px] inline-flex items-center justify-center gap-1.5 px-3.5 rounded-lg border border-neutral-700 text-xs font-medium text-neutral-200 hover:bg-neutral-900 disabled:opacity-40 transition-colors"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${testing ? 'animate-spin' : ''}`} />
              <span>Test Connection</span>
            </button>

            {!isEnvManaged && (
              <button
                type="button"
                onClick={() => setEditing((v) => !v)}
                className="min-h-[38px] inline-flex items-center justify-center gap-1.5 px-3.5 rounded-lg border border-neutral-800 text-xs font-medium text-neutral-200 hover:bg-neutral-900 transition-colors"
              >
                <Pencil className="w-3.5 h-3.5" />
                <span>{editing ? 'Hide Form' : 'Update Configuration'}</span>
              </button>
            )}

            {!isEnvManaged && !confirmRemove && (
              <button
                type="button"
                onClick={() => setConfirmRemove(true)}
                disabled={saving || testing || removing}
                className="min-h-[38px] inline-flex items-center justify-center gap-1.5 px-3.5 rounded-lg border border-neutral-800 text-xs font-medium text-rose-300 hover:bg-rose-950/30 hover:border-rose-500/40 ml-auto transition-colors"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Remove</span>
              </button>
            )}
          </div>
        )}

        {confirmRemove && (
          <div className="flex items-center justify-between gap-3 rounded-lg border border-rose-500/30 bg-rose-950/20 px-3 py-2.5 text-xs">
            <span className="text-rose-200">Remove the saved Music API configuration?</span>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setConfirmRemove(false)}
                className="px-3 py-1.5 rounded-lg border border-neutral-800 text-neutral-300 hover:bg-neutral-900"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void handleRemove()}
                disabled={removing}
                className="px-3 py-1.5 rounded-lg bg-rose-600 text-white font-semibold hover:bg-rose-500 disabled:opacity-50"
              >
                {removing ? 'Removing…' : 'Remove'}
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Feedback when not showing form */}
      {!editing && error && (
        <p
          role="alert"
          className="text-xs text-rose-300 bg-rose-950/30 border border-rose-500/30 rounded-lg px-3 py-2 break-words"
        >
          {error}
        </p>
      )}

      {!editing && notice && (
        <p
          role="status"
          className="text-xs text-emerald-200 bg-emerald-950/30 border border-emerald-500/30 rounded-lg px-3 py-2 break-words leading-relaxed"
        >
          {notice}
        </p>
      )}

      {/* One-Time Setup / Edit Form (hidden when already connected unless admin clicks Update or env not set) */}
      {editing && !isEnvManaged && (
        <form
          onSubmit={(e) => void handleSave(e)}
          className="rounded-xl border border-neutral-800 bg-neutral-950 p-4 space-y-4"
        >
          <div className="space-y-2">
            <div className="text-xs font-semibold text-white">One-Time Music Provider Setup</div>
            <div className="space-y-2">
              <label
                className={`flex items-start gap-3 p-3 rounded-lg border cursor-pointer transition-colors ${
                  provider === 'jamendo'
                    ? 'border-white bg-black'
                    : 'border-neutral-800 bg-black/40 hover:border-neutral-700'
                }`}
              >
                <input
                  type="radio"
                  name="music_provider"
                  value="jamendo"
                  checked={provider === 'jamendo'}
                  onChange={() => setProvider('jamendo')}
                  className="mt-0.5 accent-white"
                />
                <div className="space-y-0.5 min-w-0">
                  <div className="text-sm font-medium text-white">Jamendo API</div>
                  <p className="text-xs text-neutral-400 leading-relaxed">
                    Licensed independent music catalog with search, artwork, and streaming. Enter
                    your free Client ID from devportal.jamendo.com once.
                  </p>
                </div>
              </label>

              <label
                className={`flex items-start gap-3 p-3 rounded-lg border cursor-pointer transition-colors ${
                  provider === 'audius'
                    ? 'border-white bg-black'
                    : 'border-neutral-800 bg-black/40 hover:border-neutral-700'
                }`}
              >
                <input
                  type="radio"
                  name="music_provider"
                  value="audius"
                  checked={provider === 'audius'}
                  onChange={() => setProvider('audius')}
                  className="mt-0.5 accent-white"
                />
                <div className="space-y-0.5 min-w-0">
                  <div className="text-sm font-medium text-white">Audius API</div>
                  <p className="text-xs text-neutral-400 leading-relaxed">
                    Open creator music catalog with search, artwork, and streaming. API key is
                    optional for higher rate limits.
                  </p>
                </div>
              </label>
            </div>
          </div>

          <label className="block space-y-1.5 text-xs text-neutral-400">
            <span>
              {provider === 'jamendo' ? 'Jamendo Client ID' : 'Audius API Key (optional)'}
            </span>
            <div className="relative">
              <input
                type={showKey ? 'text' : 'password'}
                value={apiKeyInput}
                onChange={(e) => setApiKeyInput(e.target.value)}
                placeholder={
                  provider === 'jamendo'
                    ? 'Paste your Jamendo Client ID…'
                    : 'Optional Audius API key…'
                }
                autoComplete="off"
                className="w-full min-h-[42px] pl-3 pr-10 rounded-lg bg-black border border-neutral-800 text-sm text-white placeholder:text-neutral-600 focus:outline-none focus:border-neutral-600 font-mono"
              />
              <button
                type="button"
                onClick={() => setShowKey((v) => !v)}
                aria-label={showKey ? 'Hide API key' : 'Show API key'}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-neutral-400 hover:text-white"
              >
                {showKey ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
            <span className="block text-[11px] text-neutral-500">
              Stored securely on the server only. Never exposed in frontend code or Firebase data.
            </span>
          </label>

          {error && (
            <p
              role="alert"
              className="text-xs text-rose-300 bg-rose-950/30 border border-rose-500/30 rounded-lg px-3 py-2 break-words"
            >
              {error}
            </p>
          )}

          {notice && (
            <p
              role="status"
              className="text-xs text-emerald-200 bg-emerald-950/30 border border-emerald-500/30 rounded-lg px-3 py-2 break-words leading-relaxed"
            >
              {notice}
            </p>
          )}

          <div className="flex flex-wrap items-center gap-2 pt-1">
            <button
              type="submit"
              disabled={saving || testing || removing}
              className="min-h-[40px] inline-flex items-center justify-center gap-2 px-4 rounded-lg bg-white text-black text-xs font-semibold hover:bg-neutral-200 disabled:opacity-50 transition-colors"
            >
              {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              <span>{status?.configured ? 'Update & Verify' : 'Save & Activate'}</span>
            </button>

            <button
              type="button"
              onClick={() => void handleTest()}
              disabled={
                saving ||
                testing ||
                removing ||
                (!status?.configured && !apiKeyInput.trim() && provider !== 'audius')
              }
              className="min-h-[40px] inline-flex items-center justify-center gap-2 px-4 rounded-lg border border-neutral-700 text-xs font-medium text-neutral-200 hover:bg-neutral-900 disabled:opacity-40 transition-colors"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${testing ? 'animate-spin' : ''}`} />
              <span>Test Connection</span>
            </button>
          </div>
        </form>
      )}
    </div>
  );
};
