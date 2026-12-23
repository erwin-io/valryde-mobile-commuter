import { AppConfig } from '../app/core/app-config';

export const environment: AppConfig = {
  // Production is used by the native Capacitor build; no runtime platform/URL override.
  verifiedNativeEmailLinks: false,
  googleSignIn: { webClientId: '', iosClientId: '' },
  apiBaseUrl: 'https://valryde-api.vercel.app/api',
  trackingPreviewWsEndpoint: 'wss://valryde-services-valryde-websocket.vercel.app/api/ws',
  trackingPreviewWsTrustedOrigin: 'wss://valryde-services-valryde-websocket.vercel.app',
  // OpenFreeMap is the approved MVP reference style; swap per environment without code changes.
  mapStyleUrl: 'https://tiles.openfreemap.org/styles/liberty',
  // Cebu City overview (Tech Lead decision for the initial MVP) until the user opts in to location.
  defaultCenter: [123.8854, 10.3157],
  defaultZoom: 12,
};
