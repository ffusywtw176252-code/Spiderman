import { Capacitor, registerPlugin } from '@capacitor/core';

interface ScreenshotProtectionNativePlugin {
  setEnabled(options: { enabled: boolean }): Promise<{ enabled: boolean; supported: boolean }>;
  isEnabled(): Promise<{ enabled: boolean; supported: boolean }>;
}

const nativePlugin = registerPlugin<ScreenshotProtectionNativePlugin>('ScreenshotProtection');

export function isNativeAndroidScreenshotProtectionSupported(): boolean {
  try {
    return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
  } catch {
    return false;
  }
}

/**
 * Applies or clears Android FLAG_SECURE via the native Capacitor plugin.
 * No-ops gracefully on web browsers and PWAs, where OS-level screenshot blocking
 * is not exposed to JavaScript.
 */
export async function applyNativeScreenshotProtection(enabled: boolean): Promise<boolean> {
  if (!isNativeAndroidScreenshotProtectionSupported()) {
    return false;
  }
  try {
    const res = await nativePlugin.setEnabled({ enabled });
    return Boolean(res?.supported && res?.enabled === enabled);
  } catch {
    return false;
  }
}

/**
 * Tailwind classes that gently deter casual saving/long-press copy of protected
 * content on browsers. These do NOT prevent OS-level screenshots or cameras.
 */
export const PROTECTED_CONTENT_CLASS = 'select-none [-webkit-touch-callout:none]';
