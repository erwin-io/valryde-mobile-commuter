import { InjectionToken } from '@angular/core';

export interface AppConfig {
  /** VALRYDE API base, including the `/api` prefix. */
  apiBaseUrl: string;
  /** Explicit WSS endpoint for a trusted hosted gateway. */
  trackingPreviewWsEndpoint?: string;
  trackingPreviewWsTrustedOrigin?: string;
  /** Enable only after verified Android association and approval of the actual signing identity. */
  verifiedNativeEmailLinks?: boolean;
  googleSignIn?: { webClientId: string; iosClientId?: string };
  mapStyleUrl: string;
  /** WGS84 [longitude, latitude]. */
  defaultCenter: [number, number];
  defaultZoom: number;
}

export const APP_CONFIG = new InjectionToken<AppConfig>('APP_CONFIG');
