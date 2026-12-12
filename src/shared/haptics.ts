/**
 * Cross-platform tactile feedback helper:
 * - Uses native Capacitor Haptics automatically when packaged inside Capacitor 8 (iOS/Android)
 * - Falls back gracefully to Web Vibration API on Android Chrome PWA
 * - Safe no-op on Safari/desktop browsers without vibration support
 */
export type HapticStyle = 'light' | 'medium' | 'heavy' | 'success' | 'warning';

interface CapacitorGlobal {
  Capacitor?: {
    isNativePlatform?: () => boolean;
    Plugins?: {
      Haptics?: {
        impact?: (opts: { style: 'LIGHT' | 'MEDIUM' | 'HEAVY' }) => Promise<void>;
        notification?: (opts: { type: 'SUCCESS' | 'WARNING' | 'ERROR' }) => Promise<void>;
      };
    };
  };
}

export function triggerHaptic(style: HapticStyle = 'light'): void {
  if (typeof window === 'undefined') return;

  const cap = (window as unknown as CapacitorGlobal).Capacitor;
  const nativeHaptics = cap?.isNativePlatform?.() ? cap.Plugins?.Haptics : undefined;

  if (nativeHaptics) {
    if (style === 'success' || style === 'warning') {
      void nativeHaptics.notification?.({
        type: style === 'success' ? 'SUCCESS' : 'WARNING',
      });
    } else {
      void nativeHaptics.impact?.({
        style: style.toUpperCase() as 'LIGHT' | 'MEDIUM' | 'HEAVY',
      });
    }
    return;
  }

  if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
    const pattern =
      style === 'heavy'
        ? [28]
        : style === 'warning'
          ? [18, 40, 24]
          : style === 'success'
            ? [12, 30, 18]
            : style === 'medium'
              ? [16]
              : [8];
    try {
      navigator.vibrate(pattern);
    } catch {
      // Ignore browser vibration permission restrictions
    }
  }
}
