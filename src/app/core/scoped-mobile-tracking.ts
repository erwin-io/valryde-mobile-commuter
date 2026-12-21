import { previewSocket, type ScopedPreviewSocket } from './scoped-preview-socket';
import { HttpErrorResponse } from '@angular/common/http';
import { catchError, combineLatest, map, merge, Observable, of, switchMap, takeWhile, timeout, timer } from 'rxjs';

export type TrackingScope = 'route-direction' | 'fleet-group';
export interface Vehicle {
  jeepneyId: string;
  directionId: string | null;
  routeCompliance: 'ON_ROUTE' | 'OFF_ROUTE' | 'UNKNOWN';
  availableUntil: string;
  position: { latitude: number; longitude: number; heading: number; fixTime: string };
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
        heading === 360 || Date.parse(fixTime) > Date.parse(snapshotAt)) throw new Error('Invalid tracking position');
    seen.add(jeepneyId);
    return { jeepneyId, directionId, routeCompliance, availableUntil,
      position: { latitude: number(p['latitude'], -90, 90), longitude: number(p['longitude'], -180, 180), heading, fixTime } };
  });
  return { availability, snapshotAt, vehicles };
}

/** The caller unsubscribes on scope/role/view change; sockets require an explicitly configured secure preview endpoint. */
export function scopedTracking(load: () => Observable<unknown>, kind: TrackingScope, id: string, preview?: ScopedPreviewSocket): Observable<TrackingView> {
  if (!uuid.test(id)) return of({ status: 'scope-lost', vehicles: [] });
  const feed = merge(timer(0, 15_000), previewSocket(preview, kind, id)).pipe(switchMap(() => {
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
    return { status: 'available', vehicles: snapshot.vehicles.filter(v => Date.parse(v.availableUntil) > now + 1000) };
  }), takeWhile(view => view.status !== 'scope-lost', true));
}
