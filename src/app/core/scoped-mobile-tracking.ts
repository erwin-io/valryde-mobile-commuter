import { HttpErrorResponse } from '@angular/common/http';
import { catchError, combineLatest, map, Observable, of, switchMap, takeWhile, timeout, timer } from 'rxjs';

export type TrackingScope = 'route-direction' | 'route' | 'fleet-group';
export interface Vehicle {
  jeepneyId: string;
  directionId: string | null;
  routeId?: string;
  routeCompliance: 'ON_ROUTE' | 'OFF_ROUTE' | 'UNKNOWN';
  availableUntil: string;
  /** Public vehicle registration metadata; never driver/operator identity. */
  plateNo?: string;
  colorHex?: string;
  position: { latitude: number; longitude: number; heading: number; fixTime: string; speedKph?: number };
}
export interface Snapshot {
  availability: 'AVAILABLE' | 'UNAVAILABLE';
  snapshotAt: string;
  vehicles: Vehicle[];
}
export type TrackingView = { status: 'available' | 'unavailable' | 'scope-lost'; vehicles: Vehicle[] };

const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
function record(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new Error('Invalid tracking object');
  return value as Record<string, unknown>;
}
function timestamp(value: unknown): string {
  if (typeof value !== 'string' || !Number.isFinite(Date.parse(value))) throw new Error('Invalid tracking timestamp');
  return value;
}
function number(value: unknown, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) throw new Error('Invalid tracking coordinate');
  return value;
}

export function decodeSnapshot(value: unknown, kind: TrackingScope, id: string): Snapshot {
  const data = record(value);
  const scope = record(data['scope']);
  const availability = data['availability'];
  if (data['schemaVersion'] !== 1 || scope['kind'] !== kind || scope['id'] !== id ||
      (availability !== 'AVAILABLE' && availability !== 'UNAVAILABLE') ||
      !Array.isArray(data['vehicles']) || data['vehicles'].length > 1000) throw new Error('Invalid tracking scope');
  const snapshotAt = timestamp(data['snapshotAt']);
  if (availability === 'UNAVAILABLE') return { availability, snapshotAt, vehicles: [] };
  const seen = new Set<string>();
  const rows: unknown[] = data['vehicles'];
  const vehicles: Vehicle[] = rows.map(raw => {
    const v = record(raw), p = record(v['position']);
    const jeepneyId = v['jeepneyId'], directionId = v['directionId'], routeCompliance = v['routeCompliance'];
    const availableUntil = timestamp(v['availableUntil']), fixTime = timestamp(p['fixTime']);
    const heading = number(p['heading'], 0, 360);
    if (typeof jeepneyId !== 'string' || !uuid.test(jeepneyId) || seen.has(jeepneyId) ||
        (directionId !== null && (typeof directionId !== 'string' || !uuid.test(directionId))) ||
        (routeCompliance !== 'ON_ROUTE' && routeCompliance !== 'OFF_ROUTE' && routeCompliance !== 'UNKNOWN') ||
        (kind === 'route-direction' && (directionId !== id || routeCompliance !== 'ON_ROUTE')) ||
        (kind === 'route' && (v['routeId'] !== id || !((directionId !== null && routeCompliance === 'ON_ROUTE') || (directionId === null && routeCompliance === 'UNKNOWN')))) ||
        heading === 360 || Date.parse(fixTime) > Date.parse(snapshotAt)) throw new Error('Invalid tracking position');
    const speed = p['speedKph'];
    // Optional measured route speed is additive. Missing or malformed speed never
    // authorizes dead reckoning; zero is a legitimate stopped GPS measurement.
    const speedKph = kind === 'route' && typeof speed === 'number' && Number.isFinite(speed) && speed >= 0 && speed <= 300 ? speed : undefined;
    const plateNo = v['plateNo'];
    const colorHex = v['colorHex'];
    const publicRegistration = (kind === 'route-direction' || kind === 'route') ? {
      ...(typeof plateNo === 'string' && plateNo.trim().length > 0 && plateNo.length <= 32 && Array.from(plateNo).every(char => char.charCodeAt(0) >= 32 && char.charCodeAt(0) !== 127) ? { plateNo: plateNo.trim() } : {}),
      ...(typeof colorHex === 'string' && /^#[0-9a-f]{6}$/i.test(colorHex) ? { colorHex } : {}),
    } : {};
    seen.add(jeepneyId);
    return { jeepneyId, directionId, ...(kind === 'route' ? { routeId: id } : {}), routeCompliance, availableUntil, ...publicRegistration,
      position: { latitude: number(p['latitude'], -90, 90), longitude: number(p['longitude'], -180, 180), heading, fixTime, ...(speedKph !== undefined ? { speedKph } : {}) } };
  });
  return { availability, snapshotAt, vehicles };
}

/** The caller unsubscribes on scope/role/view change; this is the bounded automatic REST recovery feed. */
export function scopedTracking(load: () => Observable<unknown>, kind: TrackingScope, id: string): Observable<TrackingView> {
  if (!uuid.test(id)) return of({ status: 'scope-lost', vehicles: [] });
  const feed = timer(0, 15_000).pipe(switchMap(() => {
    const started = performance.now();
    return load().pipe(
      timeout(8000),
      map(value => ({ snapshot: decodeSnapshot(value, kind, id), started, scopeLost: false })),
      catchError((error: unknown) => of({ snapshot: null, started,
        scopeLost: error instanceof HttpErrorResponse && [401, 403, 404].includes(error.status) })),
    );
  }));
  return combineLatest([feed, timer(0, 1000)]).pipe(map(([{ snapshot, started, scopeLost }]): TrackingView => {
    if (scopeLost) return { status: 'scope-lost', vehicles: [] };
    if (snapshot?.availability !== 'AVAILABLE') return { status: 'unavailable', vehicles: [] };
    // Round-trip time is included conservatively; do not rely on handset wall-clock accuracy.
    const now = Date.parse(snapshot.snapshotAt) + performance.now() - started;
    return { status: 'available', vehicles: snapshot.vehicles.filter(v => Math.min(Date.parse(v.availableUntil), Date.parse(v.position.fixTime) + 30_000) > now + 1000) };
  }), takeWhile(view => view.status !== 'scope-lost', true));
}
