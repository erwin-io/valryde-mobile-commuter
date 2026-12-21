import { InjectionToken } from '@angular/core';

export interface AppConfig {
  /** VALRYDE API base, including the `/api` prefix. */
  apiBaseUrl: string;
  /** Explicit secure preview endpoint; omit in production. */
  trackingPreviewWsEndpoint?: string;
  trackingPreviewWsTrustedOrigin?: string;
  mapStyleUrl: string;
  /** WGS84 [longitude, latitude]. */
  defaultCenter: [number, number];
  defaultZoom: number;
}

export const APP_CONFIG = new InjectionToken<AppConfig>('APP_CONFIG');
