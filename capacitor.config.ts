/**
 * Capacitor 8 configuration for native iOS App Store packaging.
 * Loads 100% of assets locally from `dist/` (offline-first, compliant with Apple Guideline 4.2).
 *
 * To activate native iOS packaging on macOS with Xcode:
 *   npm install @capacitor/core @capacitor/haptics && npm install -D @capacitor/cli @capacitor/ios
 *   npm run build && npx cap add ios && npx cap sync ios && npx cap open ios
 */
const config = {
  appId: 'com.apex26.f1strategy',
  appName: 'APEX 26 F1 Strategy',
  webDir: 'dist',
  bundledWebRuntime: false,
  ios: {
    contentInset: 'automatic',
    preferredContentMode: 'mobile',
    backgroundColor: '#090c12',
    allowsLinkPreview: false,
  },
  plugins: {
    SplashScreen: {
      launchAutoHide: true,
      backgroundColor: '#090c12',
    },
  },
};

export default config;
