import type { CapacitorConfig } from '@capacitor/cli';

// appId is provisional until the owner confirms the store identifier.
const config: CapacitorConfig = {
  appId: 'com.valryde.commuter',
  appName: 'VALRYDE',
  webDir: 'dist/valryde-mobile-commuter/browser',
  // Native bridge calls/results include email challenge and authentication tokens.
  // Disable their logging in every build, including debug APKs.
  loggingBehavior: 'none',
  plugins: {
    // Capacitor 8 SystemBars: LIGHT means dark glyphs on a light surface.
    // VALRYDE uses a light app theme independent of the device theme.
    SystemBars: { style: 'LIGHT' },
    SocialLogin: {
      providers: { google: true, facebook: false, apple: false, twitter: false },
      logLevel: 0,
    },
  },
  server: {
    hostname: 'localhost',
    androidScheme: 'https',
    iosScheme: 'capacitor',
  },
};

export default config;
