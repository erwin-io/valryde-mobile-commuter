import type { CapacitorConfig } from '@capacitor/cli';

// appId is provisional until the owner confirms the store identifier.
const config: CapacitorConfig = {
  appId: 'com.valryde.commuter',
  appName: 'VALRYDE',
  webDir: 'dist/valryde-mobile-commuter/browser',
  plugins: {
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
