import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import express, { type NextFunction, type Request, type Response } from 'express';
import webPush from 'web-push';
import { z } from 'zod';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const NODE_ENV = process.env.NODE_ENV || 'development';
const FIREBASE_PROJECT_ID =
  process.env.VITE_FIREBASE_PROJECT_ID?.trim() || 'gen-lang-client-0596830961';
const FIREBASE_DATABASE_URL = (
  process.env.VITE_FIREBASE_DATABASE_URL?.trim() ||
  `https://${FIREBASE_PROJECT_ID}-default-rtdb.firebaseio.com`
).replace(/\/+$/, '');
const SUPER_ADMIN_EMAIL = 'asajim343@gmail.com';
const GOOGLE_CERTS_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';

const SERVER_DATA_DIR = path.resolve(__dirname, '.server-data');
const ENCRYPTED_CONFIG_PATH = path.resolve(SERVER_DATA_DIR, 'music-config.enc.json');
const MAX_AUDIO_STREAM_REDIRECTS = 3;

type MusicProviderId = 'jamendo' | 'audius';

interface StoredMusicSecret {
  provider: MusicProviderId;
  apiKey: string;
  updatedAt: number;
  updatedBy: string;
  lastTestedAt: number | null;
  connected: boolean;
  lastError: string | null;
}

interface EncryptedConfigEnvelope {
  v: 1;
  iv: string;
  tag: string;
  ciphertext: string;
}

interface NormalizedTrack {
  id: string;
  provider: MusicProviderId;
  title: string;
  artist: string;
  album: string;
  artworkUrl: string;
  streamUrl: string;
  durationSec: number;
  licenseName: string;
  licenseUrl: string;
  attributionUrl: string;
  downloadAllowed: boolean;
}

interface VerifiedFirebaseUser {
  uid: string;
  email: string;
  emailVerified: boolean;
}

interface AuthenticatedRequest extends Request {
  firebaseUser?: VerifiedFirebaseUser;
  isAdmin?: boolean;
}

// ---------- In-memory runtime state ----------
let memoryEncryptionKey: Buffer | null = null;
let memoryConfig: StoredMusicSecret | null = null;

// Short-lived cache of resolved stream URLs per provider:trackId so stream proxy
// never trusts client-supplied arbitrary URLs.
const resolvedStreamCache = new Map<string, { url: string; expiresAt: number }>();
const STREAM_CACHE_TTL_MS = 10 * 60 * 1000;

// Google public x509 cert cache for Firebase ID token verification
let cachedGoogleCerts: Record<string, string> | null = null;
let certsExpiresAt = 0;

// Tracks runtime health for env-based configuration without overwriting saved disk config
let envHealthState: {
  provider: MusicProviderId;
  connected: boolean;
  lastTestedAt: number | null;
  lastError: string | null;
} | null = null;

function getRawEnvProvider(): string {
  return (process.env.MUSIC_PROVIDER || '').trim().toLowerCase();
}

function getEnvProvider(): MusicProviderId | null {
  const raw = getRawEnvProvider();
  if (raw === 'jamendo' || raw === 'audius') return raw;
  if (!raw && (process.env.MUSIC_API_KEY || '').trim()) return 'jamendo';
  return null;
}

function getUnsupportedEnvProviderError(): string | null {
  const raw = getRawEnvProvider();
  if (!raw || raw === 'jamendo' || raw === 'audius') return null;
  return `Unsupported MUSIC_PROVIDER "${raw}". Supported values are "jamendo" or "audius".`;
}

function getEnvApiKey(): string {
  return (process.env.MUSIC_API_KEY || '').trim();
}

function getEncryptionKeyInfo(): { key: Buffer; persistent: boolean } {
  const envKeyRaw = (process.env.MUSIC_CONFIG_ENCRYPTION_KEY || '').trim();
  if (envKeyRaw.length >= 16) {
    return {
      key: crypto.createHash('sha256').update(envKeyRaw).digest(),
      persistent: true,
    };
  }
  if (!memoryEncryptionKey) {
    memoryEncryptionKey = crypto.randomBytes(32);
  }
  return { key: memoryEncryptionKey, persistent: false };
}

function encryptSecret(payload: StoredMusicSecret, key: Buffer): EncryptedConfigEnvelope {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const plaintext = JSON.stringify(payload);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return {
    v: 1,
    iv: iv.toString('base64'),
    tag: tag.toString('base64'),
    ciphertext: encrypted.toString('base64'),
  };
}

function decryptSecret(envelope: EncryptedConfigEnvelope, key: Buffer): StoredMusicSecret | null {
  try {
    if (!envelope || envelope.v !== 1) return null;
    const decipher = crypto.createDecipheriv(
      'aes-256-gcm',
      key,
      Buffer.from(envelope.iv, 'base64'),
    );
    decipher.setAuthTag(Buffer.from(envelope.tag, 'base64'));
    const decrypted = Buffer.concat([
      decipher.update(Buffer.from(envelope.ciphertext, 'base64')),
      decipher.final(),
    ]);
    const parsed = JSON.parse(decrypted.toString('utf8')) as Partial<StoredMusicSecret>;
    if (
      (parsed.provider !== 'jamendo' && parsed.provider !== 'audius') ||
      typeof parsed.apiKey !== 'string'
    ) {
      return null;
    }
    return {
      provider: parsed.provider,
      apiKey: parsed.apiKey,
      updatedAt: typeof parsed.updatedAt === 'number' ? parsed.updatedAt : Date.now(),
      updatedBy: typeof parsed.updatedBy === 'string' ? parsed.updatedBy : '',
      lastTestedAt: typeof parsed.lastTestedAt === 'number' ? parsed.lastTestedAt : null,
      connected: Boolean(parsed.connected),
      lastError: typeof parsed.lastError === 'string' ? parsed.lastError : null,
    };
  } catch {
    return null;
  }
}

function loadSavedAdminConfig(): StoredMusicSecret | null {
  if (memoryConfig) return memoryConfig;
  const { key, persistent } = getEncryptionKeyInfo();
  if (!persistent) return null;
  if (!fs.existsSync(ENCRYPTED_CONFIG_PATH)) return null;
  try {
    const raw = fs.readFileSync(ENCRYPTED_CONFIG_PATH, 'utf8');
    const envelope = JSON.parse(raw) as EncryptedConfigEnvelope;
    const loaded = decryptSecret(envelope, key);
    if (loaded) {
      memoryConfig = loaded;
    }
    return loaded;
  } catch {
    return null;
  }
}

function saveAdminConfig(config: StoredMusicSecret): { persistent: boolean } {
  memoryConfig = config;
  const { key, persistent } = getEncryptionKeyInfo();
  if (!persistent) {
    // Do not write unencrypted or non-recoverable secrets to disk when no env key is set
    return { persistent: false };
  }
  const safePath = path.resolve(ENCRYPTED_CONFIG_PATH);
  if (!safePath.startsWith(SERVER_DATA_DIR + path.sep)) {
    throw new Error('Invalid configuration path.');
  }
  fs.mkdirSync(SERVER_DATA_DIR, { recursive: true, mode: 0o700 });
  const envelope = encryptSecret(config, key);
  fs.writeFileSync(safePath, JSON.stringify(envelope, null, 2), { mode: 0o600 });
  return { persistent: true };
}

function clearAdminConfig(): void {
  memoryConfig = null;
  resolvedStreamCache.clear();
  try {
    if (fs.existsSync(ENCRYPTED_CONFIG_PATH)) {
      fs.unlinkSync(ENCRYPTED_CONFIG_PATH);
    }
  } catch {
    // Ignore file cleanup errors
  }
}

function recordEffectiveMusicHealth(
  source: 'env' | 'admin' | 'none',
  provider: MusicProviderId | null,
  connected: boolean,
  lastError: string | null,
): void {
  const now = Date.now();
  if (source === 'env' && provider) {
    envHealthState = {
      provider,
      connected,
      lastTestedAt: now,
      lastError,
    };
    return;
  }
  if (source === 'admin' && memoryConfig && (!provider || memoryConfig.provider === provider)) {
    try {
      saveAdminConfig({
        ...memoryConfig,
        lastTestedAt: now,
        connected,
        lastError,
      });
    } catch {
      memoryConfig = {
        ...memoryConfig,
        lastTestedAt: now,
        connected,
        lastError,
      };
    }
  }
}

function getEffectiveMusicConfig(): {
  provider: MusicProviderId | null;
  apiKey: string;
  source: 'env' | 'admin' | 'none';
  updatedAt: number | null;
  lastTestedAt: number | null;
  connected: boolean;
  lastError: string | null;
  persistent: boolean;
} {
  const unsupportedErr = getUnsupportedEnvProviderError();
  if (unsupportedErr) {
    return {
      provider: null,
      apiKey: '',
      source: 'env',
      updatedAt: null,
      lastTestedAt: null,
      connected: false,
      lastError: unsupportedErr,
      persistent: true,
    };
  }
  const envProvider = getEnvProvider();
  const envKey = getEnvApiKey();
  if (envProvider && (envKey || envProvider === 'audius')) {
    const health = envHealthState?.provider === envProvider ? envHealthState : null;
    return {
      provider: envProvider,
      apiKey: envKey,
      source: 'env',
      updatedAt: null,
      lastTestedAt: health?.lastTestedAt ?? null,
      connected: health ? health.connected : true,
      lastError: health?.lastError ?? null,
      persistent: true,
    };
  }
  const saved = loadSavedAdminConfig();
  if (saved) {
    const { persistent } = getEncryptionKeyInfo();
    return {
      provider: saved.provider,
      apiKey: saved.apiKey,
      source: 'admin',
      updatedAt: saved.updatedAt,
      lastTestedAt: saved.lastTestedAt,
      connected: saved.connected,
      lastError: saved.lastError,
      persistent,
    };
  }
  return {
    provider: null,
    apiKey: '',
    source: 'none',
    updatedAt: null,
    lastTestedAt: null,
    connected: false,
    lastError: null,
    persistent: getEncryptionKeyInfo().persistent,
  };
}

function maskApiKey(key: string): string | null {
  const trimmed = key.trim();
  if (!trimmed) return null;
  if (trimmed.length <= 4) return '••••';
  return `••••${trimmed.slice(-4)}`;
}

function isVerifiedAdmin(user: VerifiedFirebaseUser | undefined): boolean {
  if (!user || !user.email || !user.emailVerified) return false;
  return user.email.trim().toLowerCase() === SUPER_ADMIN_EMAIL;
}

// ---------- Firebase ID Token Verification ----------
function base64UrlDecode(input: string): Buffer {
  const padded = input.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (padded.length % 4)) % 4;
  return Buffer.from(padded + '='.repeat(padLen), 'base64');
}

async function fetchGoogleCerts(): Promise<Record<string, string>> {
  const now = Date.now();
  if (cachedGoogleCerts && now < certsExpiresAt) {
    return cachedGoogleCerts;
  }
  const resp = await fetch(GOOGLE_CERTS_URL);
  if (!resp.ok) {
    throw new Error('Unable to fetch authentication certificates.');
  }
  const cacheControl = resp.headers.get('cache-control') || '';
  const maxAgeMatch = cacheControl.match(/max-age=(\d+)/i);
  const maxAgeSec = maxAgeMatch ? Math.min(Math.max(Number(maxAgeMatch[1]), 60), 21600) : 3600;
  const certs = (await resp.json()) as Record<string, string>;
  cachedGoogleCerts = certs;
  certsExpiresAt = now + maxAgeSec * 1000;
  return certs;
}

async function verifyFirebaseIdToken(token: string): Promise<VerifiedFirebaseUser | null> {
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const [headerB64, payloadB64, signatureB64] = parts;
    const header = JSON.parse(base64UrlDecode(headerB64).toString('utf8')) as {
      alg?: string;
      kid?: string;
    };
    if (header.alg !== 'RS256' || !header.kid) return null;

    const certs = await fetchGoogleCerts();
    const cert = certs[header.kid];
    if (!cert) return null;

    const verifier = crypto.createVerify('RSA-SHA256');
    verifier.update(`${headerB64}.${payloadB64}`);
    verifier.end();
    const signature = base64UrlDecode(signatureB64);
    if (!verifier.verify(cert, signature)) return null;

    const payload = JSON.parse(base64UrlDecode(payloadB64).toString('utf8')) as {
      aud?: string;
      iss?: string;
      sub?: string;
      exp?: number;
      iat?: number;
      email?: string;
      email_verified?: boolean;
    };

    const nowSec = Math.floor(Date.now() / 1000);
    if (payload.aud !== FIREBASE_PROJECT_ID) return null;
    if (payload.iss !== `https://securetoken.google.com/${FIREBASE_PROJECT_ID}`) return null;
    if (!payload.sub || typeof payload.sub !== 'string') return null;
    if (typeof payload.exp !== 'number' || payload.exp <= nowSec) return null;
    if (typeof payload.iat !== 'number' || payload.iat > nowSec + 300) return null;

    return {
      uid: payload.sub,
      email: typeof payload.email === 'string' ? payload.email : '',
      emailVerified: Boolean(payload.email_verified),
    };
  } catch {
    return null;
  }
}

async function optionalAuth(
  req: AuthenticatedRequest,
  _res: Response,
  next: NextFunction,
): Promise<void> {
  const authHeader = req.headers.authorization || '';
  if (authHeader.startsWith('Bearer ')) {
    const token = authHeader.slice(7).trim();
    if (token) {
      const user = await verifyFirebaseIdToken(token);
      if (user) {
        req.firebaseUser = user;
        req.isAdmin = isVerifiedAdmin(user);
      }
    }
  }
  next();
}

async function requireAdmin(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  const authHeader = req.headers.authorization || '';
  if (!authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Sign in with your admin account to manage Music API settings.' });
    return;
  }
  const token = authHeader.slice(7).trim();
  const user = await verifyFirebaseIdToken(token);
  if (!user) {
    res.status(401).json({ error: 'Your session expired. Please sign in again.' });
    return;
  }
  if (!user.emailVerified) {
    res.status(403).json({
      error: 'Please verify your email address in Settings -> Account before changing Music API settings.',
    });
    return;
  }
  if (!isVerifiedAdmin(user)) {
    res.status(403).json({ error: 'Only an authorized administrator can manage Music API settings.' });
    return;
  }
  req.firebaseUser = user;
  req.isAdmin = true;
  next();
}

async function requireAuth(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  const authHeader = req.headers.authorization || '';
  if (!authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }
  const token = authHeader.slice(7).trim();
  const user = await verifyFirebaseIdToken(token);
  if (!user) {
    res.status(401).json({ error: 'Your session expired. Please sign in again.' });
    return;
  }
  req.firebaseUser = user;
  req.isAdmin = isVerifiedAdmin(user);
  next();
}

// ---------- URL & SSRF Safety Helpers ----------
function sanitizeSafeHttpsUrl(raw: unknown): string {
  if (typeof raw !== 'string' || !raw.trim()) return '';
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol !== 'https:') return '';
    return parsed.toString();
  } catch {
    return '';
  }
}

function isPrivateOrLoopbackHost(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  if (
    lower === 'localhost' ||
    lower.endsWith('.localhost') ||
    lower.endsWith('.local') ||
    lower === 'metadata.google.internal'
  ) {
    return true;
  }
  if (net.isIP(lower)) {
    if (lower === '127.0.0.1' || lower === '::1' || lower === '0.0.0.0') return true;
    const parts = lower.split('.').map(Number);
    if (parts.length === 4) {
      if (parts[0] === 10) return true;
      if (parts[0] === 127) return true;
      if (parts[0] === 169 && parts[1] === 254) return true;
      if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true;
      if (parts[0] === 192 && parts[1] === 168) return true;
    }
  }
  return false;
}

function isAllowedAudioHost(provider: MusicProviderId, rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    if (isPrivateOrLoopbackHost(host)) return false;
    if (provider === 'jamendo') {
      return host === 'jamendo.com' || host.endsWith('.jamendo.com');
    }
    if (provider === 'audius') {
      return (
        host === 'audius.co' ||
        host.endsWith('.audius.co') ||
        host.endsWith('.audius.org') ||
        host.includes('audius')
      );
    }
    return false;
  } catch {
    return false;
  }
}

function sanitizeTrackId(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
}

// ---------- Music Provider Adapters ----------
interface JamendoApiResponse {
  headers?: {
    status?: string;
    code?: number;
    error_message?: string;
    results_count?: number;
  };
  results?: Array<{
    id?: string;
    name?: string;
    duration?: number;
    artist_name?: string;
    album_name?: string;
    album_image?: string;
    image?: string;
    audio?: string;
    audiodownload_allowed?: boolean;
    license_ccurl?: string;
    shareurl?: string;
  }>;
}

interface AudiusTrackItem {
  id?: string;
  title?: string;
  duration?: number;
  permalink?: string;
  user?: {
    name?: string;
    handle?: string;
  };
  artwork?: {
    '150x150'?: string;
    '480x480'?: string;
    '1000x1000'?: string;
  };
  is_streamable?: boolean;
  is_downloadable?: boolean;
}

async function fetchJamendoTracks(
  apiKey: string,
  query: string,
  limit = 20,
): Promise<NormalizedTrack[]> {
  if (!apiKey) {
    throw new Error('Jamendo requires a free Client ID from devportal.jamendo.com.');
  }
  const url = new URL('https://api.jamendo.com/v3.0/tracks/');
  url.searchParams.set('client_id', apiKey);
  url.searchParams.set('format', 'json');
  url.searchParams.set('limit', String(Math.min(Math.max(limit, 1), 30)));
  url.searchParams.set('include', 'licenses');
  url.searchParams.set('audioformat', 'mp32');
  if (query.trim()) {
    url.searchParams.set('search', query.trim().slice(0, 120));
    url.searchParams.set('order', 'relevance');
  } else {
    url.searchParams.set('order', 'popularity_week');
  }

  const resp = await fetch(url.toString(), { signal: AbortSignal.timeout(10000) });
  if (!resp.ok) {
    if (resp.status === 401 || resp.status === 403) {
      throw new Error('The configured Jamendo API key is invalid, expired, or missing required permissions.');
    }
    if (resp.status === 429) {
      throw new Error('Jamendo API rate limit reached. Please try again shortly.');
    }
    throw new Error(`Jamendo API returned status ${resp.status}.`);
  }
  const data = (await resp.json()) as JamendoApiResponse;
  if (data.headers?.status && data.headers.status !== 'success') {
    const code = Number(data.headers.code || 0);
    if (code === 4 || code === 5) {
      throw new Error('The configured Jamendo Client ID is invalid or missing. Check MUSIC_API_KEY.');
    }
    if (code === 11 || code === 12) {
      throw new Error('The configured Jamendo account is suspended or rate-limited.');
    }
    throw new Error(data.headers.error_message || 'Jamendo rejected the configured API Client ID.');
  }

  const tracks: NormalizedTrack[] = [];
  for (const item of data.results || []) {
    const id = sanitizeTrackId(String(item.id || ''));
    const rawAudio = sanitizeSafeHttpsUrl(item.audio);
    if (!id || !rawAudio) continue;
    resolvedStreamCache.set(`jamendo:${id}`, {
      url: rawAudio,
      expiresAt: Date.now() + STREAM_CACHE_TTL_MS,
    });
    tracks.push({
      id,
      provider: 'jamendo',
      title: String(item.name || 'Untitled').slice(0, 120),
      artist: String(item.artist_name || 'Unknown Artist').slice(0, 120),
      album: String(item.album_name || '').slice(0, 120),
      artworkUrl: sanitizeSafeHttpsUrl(item.album_image || item.image),
      streamUrl: `/api/music/stream/jamendo/${encodeURIComponent(id)}`,
      durationSec: Number.isFinite(Number(item.duration)) ? Number(item.duration) : 0,
      licenseName: item.license_ccurl ? 'Creative Commons (Jamendo)' : 'Jamendo Licensed',
      licenseUrl: sanitizeSafeHttpsUrl(item.license_ccurl),
      attributionUrl: sanitizeSafeHttpsUrl(item.shareurl),
      downloadAllowed: Boolean(item.audiodownload_allowed),
    });
  }
  return tracks;
}

async function fetchAudiusTracks(
  apiKey: string,
  query: string,
  limit = 20,
): Promise<NormalizedTrack[]> {
  const endpoint = query.trim()
    ? 'https://api.audius.co/v1/tracks/search'
    : 'https://api.audius.co/v1/tracks/trending';
  const url = new URL(endpoint);
  url.searchParams.set('app_name', 'SPIDERMAN');
  if (query.trim()) {
    url.searchParams.set('query', query.trim().slice(0, 120));
  } else {
    url.searchParams.set('time', 'week');
  }
  url.searchParams.set('limit', String(Math.min(Math.max(limit, 1), 30)));

  const headers: Record<string, string> = {};
  if (apiKey) {
    headers['x-api-key'] = apiKey;
  }

  const resp = await fetch(url.toString(), {
    headers,
    signal: AbortSignal.timeout(10000),
  });
  if (!resp.ok) {
    if (resp.status === 401 || resp.status === 403) {
      throw new Error('The configured Audius API key is invalid, expired, or missing required permissions.');
    }
    if (resp.status === 429) {
      throw new Error('Audius API rate limit reached. Please try again shortly.');
    }
    throw new Error(`Audius API returned status ${resp.status}.`);
  }
  const json = (await resp.json()) as { data?: AudiusTrackItem[] };
  const tracks: NormalizedTrack[] = [];
  for (const item of json.data || []) {
    if (item.is_streamable === false) continue;
    const id = sanitizeTrackId(String(item.id || ''));
    if (!id) continue;
    const streamTarget = `https://api.audius.co/v1/tracks/${encodeURIComponent(id)}/stream?app_name=SPIDERMAN`;
    resolvedStreamCache.set(`audius:${id}`, {
      url: streamTarget,
      expiresAt: Date.now() + STREAM_CACHE_TTL_MS,
    });
    const permalink = item.permalink ? `https://audius.co${item.permalink.startsWith('/') ? '' : '/'}${item.permalink}` : '';
    tracks.push({
      id,
      provider: 'audius',
      title: String(item.title || 'Untitled').slice(0, 120),
      artist: String(item.user?.name || item.user?.handle || 'Unknown Artist').slice(0, 120),
      album: '',
      artworkUrl: sanitizeSafeHttpsUrl(
        item.artwork?.['480x480'] || item.artwork?.['150x150'] || item.artwork?.['1000x1000'],
      ),
      streamUrl: `/api/music/stream/audius/${encodeURIComponent(id)}`,
      durationSec: Number.isFinite(Number(item.duration)) ? Number(item.duration) : 0,
      licenseName: 'Audius Creator Stream',
      licenseUrl: 'https://audius.co/legal/terms-of-use',
      attributionUrl: sanitizeSafeHttpsUrl(permalink),
      downloadAllowed: Boolean(item.is_downloadable),
    });
  }
  return tracks;
}

async function fetchTracksFromProvider(
  provider: MusicProviderId,
  apiKey: string,
  query: string,
  limit = 20,
): Promise<NormalizedTrack[]> {
  if (provider === 'jamendo') {
    return fetchJamendoTracks(apiKey, query, limit);
  }
  return fetchAudiusTracks(apiKey, query, limit);
}

async function resolveStreamUrl(
  provider: MusicProviderId,
  apiKey: string,
  trackId: string,
): Promise<string | null> {
  const key = `${provider}:${trackId}`;
  const cached = resolvedStreamCache.get(key);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.url;
  }

  if (provider === 'jamendo') {
    if (!apiKey) return null;
    const url = new URL('https://api.jamendo.com/v3.0/tracks/');
    url.searchParams.set('client_id', apiKey);
    url.searchParams.set('format', 'json');
    url.searchParams.set('id', trackId);
    url.searchParams.set('audioformat', 'mp32');
    const resp = await fetch(url.toString(), { signal: AbortSignal.timeout(10000) });
    if (!resp.ok) return null;
    const data = (await resp.json()) as JamendoApiResponse;
    const rawAudio = sanitizeSafeHttpsUrl(data.results?.[0]?.audio);
    if (!rawAudio) return null;
    resolvedStreamCache.set(key, { url: rawAudio, expiresAt: Date.now() + STREAM_CACHE_TTL_MS });
    return rawAudio;
  }

  const streamUrl = `https://api.audius.co/v1/tracks/${encodeURIComponent(trackId)}/stream?app_name=SPIDERMAN`;
  resolvedStreamCache.set(key, { url: streamUrl, expiresAt: Date.now() + STREAM_CACHE_TTL_MS });
  return streamUrl;
}

// ---------- Validation Schemas ----------
const configBodySchema = z.object({
  provider: z.enum(['jamendo', 'audius']),
  apiKey: z.string().trim().max(256).optional().default(''),
});

// ---------- Express App ----------
const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);
app.use(express.json({ limit: '16kb' }));

app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  next();
});

// Public non-secret status endpoint (+ admin metadata if valid admin token provided)
app.get('/api/music/status', optionalAuth, (req: AuthenticatedRequest, res: Response) => {
  const effective = getEffectiveMusicConfig();
  const basePayload = {
    configured: Boolean(effective.provider && (effective.provider === 'audius' || effective.apiKey)),
    provider: effective.provider,
    connected: effective.connected,
    isAdmin: Boolean(req.isAdmin),
    userEmailVerified: req.firebaseUser ? req.firebaseUser.emailVerified : false,
  };

  if (req.isAdmin) {
    res.json({
      ...basePayload,
      source: effective.source,
      keyPreview: maskApiKey(effective.apiKey),
      updatedAt: effective.updatedAt,
      lastTestedAt: effective.lastTestedAt,
      lastError: effective.lastError,
      persistent: effective.persistent,
      envOverrideActive: effective.source === 'env',
    });
    return;
  }

  res.json(basePayload);
});

// Server-verified Super Admin identity check (strictly asajim343@gmail.com + email_verified)
app.get('/api/admin/me', optionalAuth, (req: AuthenticatedRequest, res: Response) => {
  res.json({
    isSuperAdmin: Boolean(req.isAdmin),
    emailVerified: Boolean(req.firebaseUser?.emailVerified),
    role: req.isAdmin ? 'SUPER_ADMIN' : 'USER',
  });
});

// Admin-only: read masked configuration status
app.get('/api/music/admin/config', requireAdmin, (_req: AuthenticatedRequest, res: Response) => {
  const effective = getEffectiveMusicConfig();
  res.json({
    configured: Boolean(effective.provider && (effective.provider === 'audius' || effective.apiKey)),
    provider: effective.provider,
    source: effective.source,
    keyPreview: maskApiKey(effective.apiKey),
    connected: effective.connected,
    updatedAt: effective.updatedAt,
    lastTestedAt: effective.lastTestedAt,
    lastError: effective.lastError,
    persistent: effective.persistent,
    envOverrideActive: effective.source === 'env',
  });
});

// Admin-only: save or update Music API configuration securely on server
app.post('/api/music/admin/config', requireAdmin, async (req: AuthenticatedRequest, res: Response) => {
  if (getEnvProvider() && (getEnvApiKey() || getEnvProvider() === 'audius')) {
    res.status(409).json({
      error: 'Music API is managed by server environment variables (MUSIC_PROVIDER / MUSIC_API_KEY). Update those variables in your server settings to change providers or rotate keys.',
      envOverrideActive: true,
    });
    return;
  }

  const parsed = configBodySchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Please select a valid music provider and API key.' });
    return;
  }

  const { provider, apiKey } = parsed.data;
  if (provider === 'jamendo' && apiKey.length < 4) {
    res.status(400).json({
      error: 'Enter your Jamendo Client ID (available for free at devportal.jamendo.com).',
    });
    return;
  }

  let connected = false;
  let lastError: string | null = null;
  let sampleTrackCount = 0;

  try {
    const sample = await fetchTracksFromProvider(provider, apiKey, '', 3);
    connected = true;
    sampleTrackCount = sample.length;
  } catch (err) {
    lastError = err instanceof Error ? err.message : 'Unable to connect to the music provider.';
    res.status(400).json({
      error: `Connection test failed: ${lastError}`,
      connected: false,
    });
    return;
  }

  try {
    const saved: StoredMusicSecret = {
      provider,
      apiKey,
      updatedAt: Date.now(),
      updatedBy: req.firebaseUser?.email || req.firebaseUser?.uid || 'admin',
      lastTestedAt: Date.now(),
      connected,
      lastError: null,
    };
    const { persistent } = saveAdminConfig(saved);
    resolvedStreamCache.clear();
    res.json({
      ok: true,
      configured: true,
      provider,
      source: getEffectiveMusicConfig().source,
      keyPreview: maskApiKey(apiKey),
      connected,
      lastTestedAt: saved.lastTestedAt,
      lastError: null,
      persistent,
      sampleTrackCount,
      envOverrideActive: getEffectiveMusicConfig().source === 'env',
    });
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Failed to store configuration on server.',
    });
  }
});

// Admin-only: test either candidate credentials or currently saved server configuration
app.post('/api/music/admin/test', requireAdmin, async (req: AuthenticatedRequest, res: Response) => {
  const effective = getEffectiveMusicConfig();
  const rawBody = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
  const hasCandidate = typeof rawBody.provider === 'string' && rawBody.provider.trim().length > 0;

  let testProvider: MusicProviderId | null = effective.provider;
  let testKey = effective.apiKey;

  if (hasCandidate) {
    const parsed = configBodySchema.safeParse(rawBody);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid provider or API key format.' });
      return;
    }
    testProvider = parsed.data.provider;
    testKey = parsed.data.apiKey || (effective.provider === testProvider ? effective.apiKey : '');
  }

  if (!testProvider) {
    res.status(400).json({ error: 'No music provider is configured yet.' });
    return;
  }
  if (testProvider === 'jamendo' && !testKey) {
    res.status(400).json({ error: 'Jamendo Client ID is missing.' });
    return;
  }

  try {
    const tracks = await fetchTracksFromProvider(testProvider, testKey, '', 3);
    const testedAt = Date.now();
    if (!hasCandidate) {
      recordEffectiveMusicHealth(effective.source, testProvider, true, null);
    }
    res.json({
      ok: true,
      provider: testProvider,
      connected: true,
      lastTestedAt: testedAt,
      sampleTrackCount: tracks.length,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Music provider connection test failed.';
    if (!hasCandidate) {
      recordEffectiveMusicHealth(effective.source, testProvider, false, message);
    }
    res.status(400).json({
      ok: false,
      provider: testProvider,
      connected: false,
      error: message,
    });
  }
});

// Admin-only: remove saved Music API configuration
app.delete('/api/music/admin/config', requireAdmin, (_req: AuthenticatedRequest, res: Response) => {
  clearAdminConfig();
  const effective = getEffectiveMusicConfig();
  res.json({
    ok: true,
    configured: Boolean(effective.provider && (effective.provider === 'audius' || effective.apiKey)),
    provider: effective.provider,
    source: effective.source,
    envOverrideActive: effective.source === 'env',
    note:
      effective.source === 'env'
        ? 'Saved UI configuration was removed, but server environment variables (MUSIC_PROVIDER / MUSIC_API_KEY) are still active.'
        : 'Music API configuration has been removed from the server.',
  });
});

// Browse available legal tracks from the single configured provider
app.get('/api/music/browse', optionalAuth, async (req: AuthenticatedRequest, res: Response) => {
  const effective = getEffectiveMusicConfig();
  if (!effective.provider || (effective.provider === 'jamendo' && !effective.apiKey)) {
    res.status(503).json({
      configured: false,
      provider: null,
      tracks: [],
      error: req.isAdmin
        ? effective.lastError ||
          'Music API is not configured yet. Set MUSIC_PROVIDER and MUSIC_API_KEY on the server or save your key in Settings → Music API Settings.'
        : 'Music library is temporarily unavailable.',
    });
    return;
  }

  try {
    const tracks = await fetchTracksFromProvider(effective.provider, effective.apiKey, '', 20);
    recordEffectiveMusicHealth(effective.source, effective.provider, true, null);
    res.json({
      configured: true,
      provider: effective.provider,
      tracks,
    });
  } catch (err) {
    const adminMsg =
      err instanceof Error ? err.message : 'Unable to load tracks from the configured music provider.';
    recordEffectiveMusicHealth(effective.source, effective.provider, false, adminMsg);
    res.status(502).json({
      configured: true,
      provider: effective.provider,
      tracks: [],
      error: req.isAdmin ? adminMsg : 'Music library is temporarily unavailable.',
    });
  }
});

// Search legal tracks by title, artist, or album on the single configured provider
app.get('/api/music/search', optionalAuth, async (req: AuthenticatedRequest, res: Response) => {
  const effective = getEffectiveMusicConfig();
  if (!effective.provider || (effective.provider === 'jamendo' && !effective.apiKey)) {
    res.status(503).json({
      configured: false,
      provider: null,
      tracks: [],
      error: req.isAdmin
        ? effective.lastError ||
          'Music API is not configured yet. Set MUSIC_PROVIDER and MUSIC_API_KEY on the server or save your key in Settings → Music API Settings.'
        : 'Music library is temporarily unavailable.',
    });
    return;
  }

  const q = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 120) : '';
  try {
    const tracks = await fetchTracksFromProvider(effective.provider, effective.apiKey, q, 20);
    recordEffectiveMusicHealth(effective.source, effective.provider, true, null);
    res.json({
      configured: true,
      provider: effective.provider,
      query: q,
      tracks,
    });
  } catch (err) {
    const adminMsg =
      err instanceof Error ? err.message : 'Unable to search tracks on the configured music provider.';
    recordEffectiveMusicHealth(effective.source, effective.provider, false, adminMsg);
    res.status(502).json({
      configured: true,
      provider: effective.provider,
      tracks: [],
      error: req.isAdmin ? adminMsg : 'Music search is temporarily unavailable.',
    });
  }
});

// Server-side audio proxy so API credentials never reach the browser.
// Enforces HTTPS-only allowlisted provider hosts and forwards HTTP Range headers for seeking.
app.get('/api/music/stream/:provider/:trackId', async (req: Request, res: Response) => {
  const providerRaw = String(req.params.provider || '').toLowerCase();
  if (providerRaw !== 'jamendo' && providerRaw !== 'audius') {
    res.status(400).json({ error: 'Unsupported music provider.' });
    return;
  }
  const provider: MusicProviderId = providerRaw;
  const trackId = sanitizeTrackId(String(req.params.trackId || ''));
  if (!trackId) {
    res.status(400).json({ error: 'Invalid track ID.' });
    return;
  }

  const effective = getEffectiveMusicConfig();
  const apiKey = effective.provider === provider ? effective.apiKey : provider === 'jamendo' ? getEnvApiKey() : '';
  if (provider === 'jamendo' && !apiKey) {
    res.status(503).json({ error: 'Jamendo API key is not configured on the server.' });
    return;
  }

  try {
    const initialTargetUrl = await resolveStreamUrl(provider, apiKey, trackId);
    if (!initialTargetUrl || !isAllowedAudioHost(provider, initialTargetUrl)) {
      res.status(404).json({ error: 'Track audio stream is unavailable.' });
      return;
    }

    const requestHeaders: Record<string, string> = {};
    if (typeof req.headers.range === 'string' && /^bytes=\d*-\d*$/i.test(req.headers.range.trim())) {
      requestHeaders.range = req.headers.range.trim();
    }
    if (provider === 'audius' && apiKey) {
      requestHeaders['x-api-key'] = apiKey;
    }

    let currentTargetUrl: string = initialTargetUrl;
    let upstream: globalThis.Response | null = null;
    for (let attempt = 0; attempt <= MAX_AUDIO_STREAM_REDIRECTS; attempt += 1) {
      const resp: globalThis.Response = await fetch(currentTargetUrl, {
        headers: requestHeaders,
        redirect: 'manual',
        signal: AbortSignal.timeout(15000),
      });

      if (resp.status >= 300 && resp.status < 400) {
        const location: string | null = resp.headers.get('location');
        if (!location) {
          res.status(502).json({ error: 'Invalid audio stream redirect.' });
          return;
        }
        const nextUrl: string = new URL(location, currentTargetUrl).toString();
        if (!isAllowedAudioHost(provider, nextUrl)) {
          res.status(502).json({ error: 'Audio stream host is not permitted.' });
          return;
        }
        currentTargetUrl = nextUrl;
        continue;
      }

      upstream = resp;
      break;
    }

    if (!upstream || (!upstream.ok && upstream.status !== 206)) {
      if (upstream && (upstream.status === 401 || upstream.status === 403)) {
        recordEffectiveMusicHealth(
          effective.source,
          effective.provider,
          false,
          `Stream request rejected (${upstream.status}). Check that the configured ${provider} API key is valid and has streaming permissions.`,
        );
      }
      res.status(upstream?.status === 404 ? 404 : 502).json({
        error: 'Audio playback is currently unavailable.',
      });
      return;
    }

    const contentType = upstream.headers.get('content-type') || 'audio/mpeg';
    if (!contentType.toLowerCase().startsWith('audio/') && !contentType.toLowerCase().includes('octet-stream')) {
      res.status(502).json({ error: 'Provider returned an unsupported media format.' });
      return;
    }

    res.status(upstream.status);
    res.setHeader('Content-Type', contentType.toLowerCase().startsWith('audio/') ? contentType : 'audio/mpeg');
    const contentLength = upstream.headers.get('content-length');
    const contentRange = upstream.headers.get('content-range');
    const acceptRanges = upstream.headers.get('accept-ranges');
    if (contentLength) res.setHeader('Content-Length', contentLength);
    if (contentRange) res.setHeader('Content-Range', contentRange);
    res.setHeader('Accept-Ranges', acceptRanges || 'bytes');
    res.setHeader('Cache-Control', 'private, max-age=300');

    if (!upstream.body) {
      res.end();
      return;
    }

    const nodeStream = Readable.fromWeb(upstream.body as Parameters<typeof Readable.fromWeb>[0]);
    req.on('close', () => {
      nodeStream.destroy();
    });
    nodeStream.pipe(res);
  } catch {
    if (!res.headersSent) {
      res.status(502).json({ error: 'Audio playback is temporarily unavailable.' });
    }
  }
});

// ---------- Web Push (VAPID) Server-Side Infrastructure ----------
interface ServerPushSubscription {
  id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
  userAgent?: string;
  updatedAt: number;
}

interface ServerNotificationPrefs {
  pushEnabled: boolean;
  messageNotifications: boolean;
  callNotifications: boolean;
  soundEnabled: boolean;
  updatedAt: number;
}

const serverPushSubscriptions = new Map<string, Map<string, ServerPushSubscription>>();
const serverNotificationPrefs = new Map<string, ServerNotificationPrefs>();
const dispatchedPushEventIds = new Set<string>();
const MAX_DISPATCHED_EVENT_IDS = 2000;

let vapidInitializedFor = '';
let cachedAdminAccessToken: { token: string; expiresAt: number } | null = null;

function getVapidConfig(): {
  configured: boolean;
  publicKey: string | null;
  privateKey: string | null;
  subject: string;
  missing: string[];
} {
  const publicKey = (process.env.VAPID_PUBLIC_KEY || '').trim();
  const privateKey = (process.env.VAPID_PRIVATE_KEY || '').trim();
  const subject = (process.env.VAPID_SUBJECT || '').trim() || 'mailto:notifications@spiderman.app';
  const missing: string[] = [];
  if (!publicKey) missing.push('VAPID_PUBLIC_KEY');
  if (!privateKey) missing.push('VAPID_PRIVATE_KEY');

  if (publicKey && privateKey) {
    const fingerprint = `${subject}:${publicKey.slice(0, 12)}`;
    if (vapidInitializedFor !== fingerprint) {
      try {
        webPush.setVapidDetails(subject, publicKey, privateKey);
        vapidInitializedFor = fingerprint;
      } catch {
        return {
          configured: false,
          publicKey: null,
          privateKey: null,
          subject,
          missing: ['VALID_VAPID_KEYPAIR'],
        };
      }
    }
    return { configured: true, publicKey, privateKey, subject, missing: [] };
  }

  return {
    configured: false,
    publicKey: null,
    privateKey: null,
    subject,
    missing,
  };
}

function isSafePushEndpoint(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return false;
    if (isPrivateOrLoopbackHost(parsed.hostname)) return false;
    return rawUrl.length <= 1024;
  } catch {
    return false;
  }
}

function rememberDispatchedPushEvent(eventId: string): boolean {
  if (dispatchedPushEventIds.has(eventId)) return true;
  dispatchedPushEventIds.add(eventId);
  if (dispatchedPushEventIds.size > MAX_DISPATCHED_EVENT_IDS) {
    const oldest = dispatchedPushEventIds.values().next().value;
    if (oldest) dispatchedPushEventIds.delete(oldest);
  }
  return false;
}

function base64UrlEncode(input: Buffer | string): string {
  const buf = typeof input === 'string' ? Buffer.from(input, 'utf8') : input;
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

async function getFirebaseAdminAccessToken(): Promise<string | null> {
  const rawJson = (process.env.FIREBASE_SERVICE_ACCOUNT_JSON || '').trim();
  if (!rawJson) return null;
  const now = Date.now();
  if (cachedAdminAccessToken && now < cachedAdminAccessToken.expiresAt - 60_000) {
    return cachedAdminAccessToken.token;
  }
  try {
    const sa = JSON.parse(rawJson) as {
      client_email?: string;
      private_key?: string;
      token_uri?: string;
    };
    if (!sa.client_email || !sa.private_key) return null;
    const tokenUri = sa.token_uri || 'https://oauth2.googleapis.com/token';
    const nowSec = Math.floor(now / 1000);
    const header = base64UrlEncode(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
    const claim = base64UrlEncode(
      JSON.stringify({
        iss: sa.client_email,
        scope:
          'https://www.googleapis.com/auth/firebase.database https://www.googleapis.com/auth/userinfo.email',
        aud: tokenUri,
        iat: nowSec,
        exp: nowSec + 3600,
      }),
    );
    const signer = crypto.createSign('RSA-SHA256');
    signer.update(`${header}.${claim}`);
    signer.end();
    const signature = base64UrlEncode(signer.sign(sa.private_key));
    const assertion = `${header}.${claim}.${signature}`;

    const resp = await fetch(tokenUri, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
        assertion,
      }),
      signal: AbortSignal.timeout(8000),
    });
    if (!resp.ok) return null;
    const data = (await resp.json()) as { access_token?: string; expires_in?: number };
    if (!data.access_token) return null;
    cachedAdminAccessToken = {
      token: data.access_token,
      expiresAt: now + (Number(data.expires_in) || 3600) * 1000,
    };
    return data.access_token;
  } catch {
    return null;
  }
}

async function verifyFriendshipViaRtdb(
  senderUid: string,
  recipientUid: string,
  senderIdToken: string,
): Promise<boolean> {
  try {
    const safeSender = encodeURIComponent(senderUid);
    const safeRecipient = encodeURIComponent(recipientUid);
    const url = `${FIREBASE_DATABASE_URL}/friends/${safeSender}/${safeRecipient}.json?auth=${encodeURIComponent(senderIdToken)}`;
    const resp = await fetch(url, { signal: AbortSignal.timeout(6000) });
    if (!resp.ok) return false;
    const val = await resp.json();
    return Boolean(val && typeof val === 'object');
  } catch {
    return false;
  }
}

async function getRecipientPrefsForPush(recipientUid: string): Promise<ServerNotificationPrefs> {
  const adminToken = await getFirebaseAdminAccessToken();
  if (adminToken) {
    try {
      const url = `${FIREBASE_DATABASE_URL}/userNotificationSettings/${encodeURIComponent(recipientUid)}.json?access_token=${encodeURIComponent(adminToken)}`;
      const resp = await fetch(url, { signal: AbortSignal.timeout(6000) });
      if (resp.ok) {
        const data = (await resp.json()) as Partial<ServerNotificationPrefs> | null;
        if (data && typeof data === 'object') {
          return {
            pushEnabled: data.pushEnabled !== false,
            messageNotifications: data.messageNotifications !== false,
            callNotifications: data.callNotifications !== false,
            soundEnabled: data.soundEnabled !== false,
            updatedAt: typeof data.updatedAt === 'number' ? data.updatedAt : Date.now(),
          };
        }
      }
    } catch {
      // Fall back to server-synced preferences
    }
  }
  const cached = serverNotificationPrefs.get(recipientUid);
  if (cached) return cached;
  return {
    pushEnabled: true,
    messageNotifications: true,
    callNotifications: true,
    soundEnabled: true,
    updatedAt: Date.now(),
  };
}

async function getRecipientPushSubscriptions(recipientUid: string): Promise<ServerPushSubscription[]> {
  const byId = new Map<string, ServerPushSubscription>();
  const adminToken = await getFirebaseAdminAccessToken();
  if (adminToken) {
    try {
      const url = `${FIREBASE_DATABASE_URL}/userPushSubscriptions/${encodeURIComponent(recipientUid)}.json?access_token=${encodeURIComponent(adminToken)}`;
      const resp = await fetch(url, { signal: AbortSignal.timeout(6000) });
      if (resp.ok) {
        const data = (await resp.json()) as Record<string, ServerPushSubscription> | null;
        if (data && typeof data === 'object') {
          for (const [key, sub] of Object.entries(data)) {
            if (sub && sub.endpoint && sub.p256dh && sub.auth && isSafePushEndpoint(sub.endpoint)) {
              byId.set(key, { ...sub, id: sub.id || key });
            }
          }
        }
      }
    } catch {
      // Fall back to runtime memory registry
    }
  }
  const mem = serverPushSubscriptions.get(recipientUid);
  if (mem) {
    for (const [key, sub] of mem.entries()) {
      if (!byId.has(key) && isSafePushEndpoint(sub.endpoint)) {
        byId.set(key, sub);
      }
    }
  }
  return Array.from(byId.values());
}

async function removeExpiredPushSubscription(recipientUid: string, subId: string): Promise<void> {
  serverPushSubscriptions.get(recipientUid)?.delete(subId);
  const adminToken = await getFirebaseAdminAccessToken();
  if (adminToken) {
    try {
      const url = `${FIREBASE_DATABASE_URL}/userPushSubscriptions/${encodeURIComponent(recipientUid)}/${encodeURIComponent(subId)}.json?access_token=${encodeURIComponent(adminToken)}`;
      await fetch(url, { method: 'DELETE', signal: AbortSignal.timeout(5000) });
    } catch {
      // Ignore cleanup errors
    }
  }
}

const pushSubscribeSchema = z.object({
  id: z.string().trim().min(4).max(120).regex(/^[a-zA-Z0-9_-]+$/),
  endpoint: z.string().trim().min(10).max(1024),
  p256dh: z.string().trim().min(10).max(512),
  auth: z.string().trim().min(8).max(256),
  userAgent: z.string().trim().max(320).optional(),
  prefs: z
    .object({
      pushEnabled: z.boolean(),
      messageNotifications: z.boolean(),
      callNotifications: z.boolean(),
      soundEnabled: z.boolean(),
    })
    .optional(),
});

const pushUnsubscribeSchema = z.object({
  id: z.string().trim().min(4).max(120).regex(/^[a-zA-Z0-9_-]+$/).optional(),
  endpoint: z.string().trim().max(1024).optional(),
});

const pushPrefsSchema = z.object({
  pushEnabled: z.boolean(),
  messageNotifications: z.boolean(),
  callNotifications: z.boolean(),
  soundEnabled: z.boolean(),
});

const pushNotifySchema = z.object({
  type: z.enum(['message', 'incoming_call']),
  recipientUid: z.string().trim().min(2).max(128),
  eventId: z.string().trim().min(4).max(140).regex(/^[a-zA-Z0-9_:-]+$/),
  title: z.string().trim().min(1).max(80),
  body: z.string().trim().min(1).max(200),
  avatarUrl: z.string().trim().max(512).optional(),
  convId: z.string().trim().max(260).optional(),
  callId: z.string().trim().max(140).optional(),
});

// Public VAPID public key & server readiness status (NEVER exposes private key)
app.get('/api/push/config', (_req: Request, res: Response) => {
  const vapid = getVapidConfig();
  res.json({
    configured: vapid.configured,
    publicKey: vapid.publicKey,
    firebaseAdminConfigured: Boolean((process.env.FIREBASE_SERVICE_ACCOUNT_JSON || '').trim()),
    missing: vapid.missing,
  });
});

// Register authenticated user's browser PushSubscription reference
app.post('/api/push/subscribe', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  const parsed = pushSubscribeSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid push subscription payload.' });
    return;
  }
  const { id, endpoint, p256dh, auth, userAgent, prefs } = parsed.data;
  if (!isSafePushEndpoint(endpoint)) {
    res.status(400).json({ error: 'Push subscription endpoint must be a valid public HTTPS URL.' });
    return;
  }
  const uid = req.firebaseUser!.uid;
  let userMap = serverPushSubscriptions.get(uid);
  if (!userMap) {
    userMap = new Map();
    serverPushSubscriptions.set(uid, userMap);
  }
  userMap.set(id, {
    id,
    endpoint,
    p256dh,
    auth,
    userAgent,
    updatedAt: Date.now(),
  });
  if (prefs) {
    serverNotificationPrefs.set(uid, { ...prefs, updatedAt: Date.now() });
  }
  res.json({ ok: true, id });
});

// Remove authenticated user's push subscription reference
app.post('/api/push/unsubscribe', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  const parsed = pushUnsubscribeSchema.safeParse(req.body || {});
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid unsubscribe request.' });
    return;
  }
  const uid = req.firebaseUser!.uid;
  const userMap = serverPushSubscriptions.get(uid);
  if (userMap) {
    if (parsed.data.id) {
      userMap.delete(parsed.data.id);
    } else if (parsed.data.endpoint) {
      for (const [k, v] of userMap.entries()) {
        if (v.endpoint === parsed.data.endpoint) userMap.delete(k);
      }
    } else {
      userMap.clear();
    }
  }
  res.json({ ok: true });
});

// Keep owner-authenticated notification preference cache in sync for push enforcement
app.post('/api/push/preferences', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  const parsed = pushPrefsSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid notification preferences.' });
    return;
  }
  const uid = req.firebaseUser!.uid;
  serverNotificationPrefs.set(uid, {
    ...parsed.data,
    updatedAt: Date.now(),
  });
  res.json({ ok: true });
});

// Send real VAPID Web Push notification to an accepted friend
app.post('/api/push/notify', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
  const vapid = getVapidConfig();
  if (!vapid.configured) {
    res.json({
      ok: false,
      configured: false,
      sent: 0,
      message: 'Web Push VAPID keys are not configured on the server.',
    });
    return;
  }

  const parsed = pushNotifySchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid notification payload.' });
    return;
  }

  const senderUid = req.firebaseUser!.uid;
  const { type, recipientUid, eventId, title, body, avatarUrl, convId, callId } = parsed.data;
  if (recipientUid === senderUid) {
    res.status(400).json({ error: 'Cannot send push notification to yourself.' });
    return;
  }

  if (rememberDispatchedPushEvent(`${recipientUid}:${eventId}`)) {
    res.json({ ok: true, configured: true, sent: 0, deduplicated: true });
    return;
  }

  const senderIdToken = (req.headers.authorization || '').slice(7).trim();
  const isFriend = await verifyFriendshipViaRtdb(senderUid, recipientUid, senderIdToken);
  if (!isFriend) {
    res.status(403).json({ error: 'You can only send notifications to accepted friends.' });
    return;
  }

  const prefs = await getRecipientPrefsForPush(recipientUid);
  if (!prefs.pushEnabled) {
    res.json({ ok: true, configured: true, sent: 0, suppressed: 'push_disabled' });
    return;
  }
  if (type === 'message' && !prefs.messageNotifications) {
    res.json({ ok: true, configured: true, sent: 0, suppressed: 'messages_disabled' });
    return;
  }
  if (type === 'incoming_call' && !prefs.callNotifications) {
    res.json({ ok: true, configured: true, sent: 0, suppressed: 'calls_disabled' });
    return;
  }

  const subscriptions = await getRecipientPushSubscriptions(recipientUid);
  if (subscriptions.length === 0) {
    res.json({ ok: true, configured: true, sent: 0, reason: 'no_active_subscriptions' });
    return;
  }

  const safeAvatar = sanitizeSafeHttpsUrl(avatarUrl);
  const payload = JSON.stringify({
    eventId,
    type,
    title,
    body,
    avatarUrl: safeAvatar || '',
    peerUid: senderUid,
    convId: convId || '',
    callId: callId || '',
    silent: !prefs.soundEnabled,
    tag: type === 'incoming_call' && callId ? `call:${callId}` : `event:${eventId}`,
    timestamp: Date.now(),
    url:
      type === 'incoming_call' && callId
        ? `./?call=${encodeURIComponent(callId)}&caller=${encodeURIComponent(senderUid)}&action=open`
        : `./?tab=message&chat=${encodeURIComponent(senderUid)}`,
  });

  let sent = 0;
  let failed = 0;

  await Promise.all(
    subscriptions.map(async (sub) => {
      try {
        await webPush.sendNotification(
          {
            endpoint: sub.endpoint,
            keys: {
              p256dh: sub.p256dh,
              auth: sub.auth,
            },
          },
          payload,
          {
            TTL: type === 'incoming_call' ? 45 : 3600,
            urgency: type === 'incoming_call' ? 'high' : 'normal',
          },
        );
        sent += 1;
      } catch (err) {
        failed += 1;
        const statusCode = (err as { statusCode?: number })?.statusCode;
        if (statusCode === 404 || statusCode === 410) {
          await removeExpiredPushSubscription(recipientUid, sub.id);
        }
      }
    }),
  );

  res.json({ ok: true, configured: true, sent, failed });
});

// Unknown API route handler
app.all('/api/*', (_req, res) => {
  res.status(404).json({ error: 'API endpoint not found.' });
});

async function startServer(): Promise<void> {
  if (NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.resolve(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`SPIDERMAN server running on http://localhost:${PORT}`);
  });
}

void startServer();
