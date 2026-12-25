import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core';

export type AudioRouteType =
  | 'speaker'
  | 'earpiece'
  | 'bluetooth'
  | 'wired'
  | 'default'
  | 'unknown';

export interface AudioRouteState {
  supported: boolean;
  speakerOn: boolean;
  routeType: AudioRouteType;
  routeLabel: string;
  hasSpeaker?: boolean;
  hasEarpiece?: boolean;
  hasWiredHeadset?: boolean;
  hasBluetooth?: boolean;
  applied?: boolean;
  error?: string;
}

interface CallAudioRoutingNativePlugin {
  startCallSession(): Promise<AudioRouteState>;
  setSpeakerEnabled(options: { enabled: boolean }): Promise<AudioRouteState>;
  getAudioRouteState(): Promise<AudioRouteState>;
  endCallSession(): Promise<{ supported: boolean; restored: boolean }>;
  addListener(
    eventName: 'routeChanged',
    listenerFunc: (state: AudioRouteState) => void,
  ): Promise<PluginListenerHandle>;
}

const nativePlugin = registerPlugin<CallAudioRoutingNativePlugin>('CallAudioRouting');

export function isNativeAndroidAudioRoutingSupported(): boolean {
  try {
    return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
  } catch {
    return false;
  }
}

/**
 * Returns true when running in an Android browser or installed Chrome PWA
 * (outside the native Capacitor Android shell), where JS cannot access
 * Android AudioManager MODE_IN_COMMUNICATION or earpiece/speaker switching.
 */
export function isAndroidWebWithoutNativeAudioRouting(): boolean {
  if (isNativeAndroidAudioRoutingSupported()) return false;
  if (typeof navigator === 'undefined') return false;
  return /Android/i.test(navigator.userAgent || '');
}

export const ANDROID_PWA_AUDIO_ROUTE_NOTICE =
  'Chrome PWA on Android cannot switch between the earpiece and loudspeaker. Use the Android app for true earpiece/speaker routing, or connect Bluetooth/wired headphones.';

export async function startNativeCallAudioSession(): Promise<AudioRouteState | null> {
  if (!isNativeAndroidAudioRoutingSupported()) return null;
  try {
    return await nativePlugin.startCallSession();
  } catch (err) {
    return {
      supported: false,
      speakerOn: false,
      routeType: 'unknown',
      routeLabel: 'Default',
      error: err instanceof Error ? err.message : 'Native audio routing unavailable',
    };
  }
}

export async function setNativeSpeakerEnabled(enabled: boolean): Promise<AudioRouteState | null> {
  if (!isNativeAndroidAudioRoutingSupported()) return null;
  try {
    return await nativePlugin.setSpeakerEnabled({ enabled });
  } catch (err) {
    return {
      supported: false,
      speakerOn: false,
      routeType: 'unknown',
      routeLabel: 'Default',
      applied: false,
      error: err instanceof Error ? err.message : 'Failed to change speaker route',
    };
  }
}

export async function getNativeAudioRouteState(): Promise<AudioRouteState | null> {
  if (!isNativeAndroidAudioRoutingSupported()) return null;
  try {
    return await nativePlugin.getAudioRouteState();
  } catch {
    return null;
  }
}

export async function endNativeCallAudioSession(): Promise<void> {
  if (!isNativeAndroidAudioRoutingSupported()) return;
  try {
    await nativePlugin.endCallSession();
  } catch {
    // Ignore teardown failures
  }
}

export async function subscribeNativeAudioRouteChanged(
  onChange: (state: AudioRouteState) => void,
): Promise<(() => void) | null> {
  if (!isNativeAndroidAudioRoutingSupported()) return null;
  try {
    const handle = await nativePlugin.addListener('routeChanged', onChange);
    return () => {
      void handle.remove().catch(() => {});
    };
  } catch {
    return null;
  }
}
