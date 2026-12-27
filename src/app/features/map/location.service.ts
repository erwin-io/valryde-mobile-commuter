import { Injectable, InjectionToken, inject } from '@angular/core';
import { Geolocation } from '@capacitor/geolocation';

export type LngLat = [number, number];

export type LocationResult =
  | { kind: 'located'; position: LngLat }
  | { kind: 'denied' }
  | { kind: 'unavailable'; reason?: 'disabled' | 'timeout' | 'provider' };

export const GEOLOCATION = new InjectionToken<
  Pick<typeof Geolocation, 'getCurrentPosition' | 'checkPermissions' | 'watchPosition' | 'clearWatch'>
>('GEOLOCATION', { providedIn: 'root', factory: () => Geolocation });

/** Foreground on-device location. Locate/watch do not transmit; a caller may explicitly share with scoped tracking or trip discovery. */
@Injectable({ providedIn: 'root' })
export class LocationService {
  private readonly geolocation = inject(GEOLOCATION);

  async isGranted(): Promise<boolean> {
    const permissions = await this.readPermissions();
    return permissions?.location === 'granted' || permissions?.coarseLocation === 'granted';
  }

  /** A user-initiated fix can request precise location, but must respect an approximate-only grant. */
  async locate(): Promise<LocationResult> {
    const permissions = await this.readPermissions();
    const highAccuracy = !(permissions?.coarseLocation === 'granted' && permissions.location !== 'granted');
    try {
      return await this.acquire(highAccuracy, 20_000);
    } catch (error) {
      const failure = await this.classifyError(error);
      // A single lower-power fallback can recover from a slow GPS cold start. Never retry a refusal
      // or disabled provider, and never start another permission prompt after a failed request.
      if (highAccuracy && failure.kind === 'unavailable' &&
        failure.reason === 'timeout' && await this.isGranted()) {
        try {
          return await this.acquire(false, 10_000);
        } catch (fallbackError) {
          return this.classifyError(fallbackError);
        }
      }
      return failure;
    }
  }

  private async acquire(enableHighAccuracy: boolean, timeout: number): Promise<LocationResult> {
    const { coords } = await this.geolocation.getCurrentPosition({
      enableHighAccuracy,
      timeout,
      maximumAge: 60_000,
    });
    const position = validPosition(coords.longitude, coords.latitude);
    return position ? { kind: 'located', position } : { kind: 'unavailable' };
  }

  /**
   * Foreground position updates for follow mode. Returns a stop function; call it whenever following
   * ends so the GPS is not kept running. `onError` reports a denied or failed watch once, then stops.
   */
  async watch(onPosition: (position: LngLat) => void, onError: (result: LocationResult) => void): Promise<() => void> {
    let stopped = false;
    let cleared = false;
    let id: string | undefined;
    const clear = () => {
      if (id === undefined || cleared) return;
      cleared = true;
      void this.geolocation.clearWatch({ id }).catch(() => undefined);
    };
    const stop = () => {
      if (stopped) {
        clear();
        return;
      }
      stopped = true;
      clear();
    };
    try {
      const permissions = await this.readPermissions();
      const highAccuracy = !(permissions?.coarseLocation === 'granted' && permissions.location !== 'granted');
      id = await this.geolocation.watchPosition({ enableHighAccuracy: highAccuracy, timeout: 20_000, maximumAge: 5_000 }, (position, error) => {
        if (stopped) return;
        if (position) {
          const coordinates = validPosition(position.coords.longitude, position.coords.latitude);
          if (coordinates) onPosition(coordinates);
          else {
            stop();
            onError({ kind: 'unavailable' });
          }
        } else if (error) {
          stop();
          void this.classifyError(error).then(onError);
        }
      });
      if (stopped) clear(); // stop() was called before the watch id arrived
    } catch (error) {
      stop();
      onError(await this.classifyError(error));
    }
    return stop;
  }

  private async readPermissions() {
    try {
      return await this.geolocation.checkPermissions();
    } catch {
      return undefined;
    }
  }

  private async classifyError(error: unknown): Promise<LocationResult> {
    const code = typeof error === 'object' && error !== null && 'code' in error ? error.code : undefined;
    if (code === 'OS-PLUG-GLOC-0007' || code === 'OS-PLUG-GLOC-0009' || code === 'OS-PLUG-GLOC-0017') {
      return { kind: 'unavailable', reason: 'disabled' };
    }
    if (code === 'OS-PLUG-GLOC-0010' || code === 3) return { kind: 'unavailable', reason: 'timeout' };
    if (code === 'OS-PLUG-GLOC-0003' || code === 1) return { kind: 'denied' };
    const permissions = await this.readPermissions();
    if (permissions?.location === 'denied' && permissions.coarseLocation !== 'granted') return { kind: 'denied' };
    if (code === 'OS-PLUG-GLOC-0014' || code === 'OS-PLUG-GLOC-0015' || code === 'OS-PLUG-GLOC-0016') {
      return { kind: 'unavailable', reason: 'provider' };
    }
    return { kind: 'unavailable' };
  }

}

/** Shared, actionable copy for map, place picker and nearby discovery. */
export function locationFailureMessage(result: LocationResult): string {
  if (result.kind === 'denied') return 'Location permission was denied. Allow location for VALRYDE in your device settings.';
  if (result.kind === 'unavailable') {
    if (result.reason === 'disabled') return 'Turn on Location in your device settings and try again.';
    if (result.reason === 'timeout') return 'Your phone could not get a location fix yet. Try again where GPS reception is better.';
    if (result.reason === 'provider') return 'Check your device location settings and location accuracy, then try again.';
  }
  return 'Your location is unavailable. Check your device location settings and try again.';
}

function validPosition(longitude: number, latitude: number): LngLat | null {
  return Number.isFinite(longitude) &&
    Number.isFinite(latitude) &&
    longitude >= -180 &&
    longitude <= 180 &&
    latitude >= -90 &&
    latitude <= 90
    ? [longitude, latitude]
    : null;
}
