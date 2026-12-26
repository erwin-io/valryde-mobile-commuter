import { Observable } from 'rxjs';
import { decodeSnapshot, type Vehicle } from './scoped-mobile-tracking';
interface TrackingSocketOptions {
  endpoint?: string;
  trustedPreviewOrigin?: string;
  apiBase: string;
  pageUrl: string;
  token: () => string | null | Promise<string | null>;
  connect?: (url: string) => WebSocket;
}

export type Center = { latitude: number; longitude: number };
export type AdaptiveVehicle = Vehicle & ({ tier: 'live'; distanceMeters?: number } | { tier: 'estimated'; distanceMeters: number });
export type AdaptiveTrackingView = { status: 'connecting' | 'available' | 'unavailable' | 'scope-lost'; vehicles: AdaptiveVehicle[] };
export function decodeAdaptive(value: unknown, direction: string, nearby = true): { vehicles: AdaptiveVehicle[]; snapshotAt: string } {
  const snapshot = decodeSnapshot(value, 'route-direction', direction);
  const frame = value as { type?: unknown; vehicles: { tier?: unknown; distanceMeters?: unknown }[] };
  if (frame.type !== 'tracking-snapshot') throw new Error('Invalid adaptive frame');
  const vehicles = snapshot.vehicles.map((v, i): AdaptiveVehicle => {
    const raw = frame.vehicles[i], tier = raw.tier, distanceMeters = raw.distanceMeters;
    if (!nearby) {
      if (tier !== 'live' || distanceMeters !== undefined) throw new Error('Invalid route tracking tier');
      return { ...v, tier };
    }
    if ((tier !== 'live' && tier !== 'estimated') || typeof distanceMeters !== 'number' ||
        !Number.isFinite(distanceMeters) || distanceMeters < 0 || distanceMeters > 5000 ||
        (tier === 'live' && distanceMeters > 3000)) throw new Error('Invalid tracking tier');
    return { ...v, tier, distanceMeters };
  });
  return { vehicles, snapshotAt: snapshot.snapshotAt };
}
const vehicleIdPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
export function applyAdaptiveDelta(value: unknown, direction: string, previous: AdaptiveVehicle[], nearby = true): { vehicles: AdaptiveVehicle[]; snapshotAt: string } {
  if (!value || typeof value !== 'object') throw new Error('Invalid delta');
  const delta = value as Record<string, unknown>;
  const changes = delta['positions'], removed = delta['removedVehicleIds'];
  if (delta['type'] !== 'tracking-delta' || !Array.isArray(changes) || !Array.isArray(removed) ||
      changes.length > 1000 || removed.length > 1000 ||
      (delta['availability'] === 'UNAVAILABLE' && changes.length)) throw new Error('Invalid delta');
  const ids = new Set<string>();
  for (const id of removed as unknown[]) {
    if (typeof id !== 'string' || !vehicleIdPattern.test(id) || ids.has(id)) throw new Error('Invalid removed vehicle ID');
    ids.add(id);
  }
  const update = decodeAdaptive({ ...delta, type: 'tracking-snapshot', vehicles: changes }, direction, nearby);
  const rows = new Map(previous.map(row => [row.jeepneyId, row]));
  for (const id of ids) if (!rows.delete(id)) throw new Error('Unknown removed vehicle');
  for (const changed of update.vehicles) {
    if (ids.has(changed.jeepneyId)) throw new Error('Contradictory vehicle update');
    const old = rows.get(changed.jeepneyId);
    if (old && Date.parse(changed.position.fixTime) < Date.parse(old.position.fixTime)) throw new Error('Out of order fix');
    rows.set(changed.jeepneyId, changed);
  }
  if (rows.size > 1000 || (delta['availability'] === 'UNAVAILABLE' && rows.size)) throw new Error('Invalid adaptive state');
  return { vehicles: [...rows.values()], snapshotAt: update.snapshotAt };
}
/** Skip ordinary GPS jitter so a center change does not force a new full snapshot every fix. */
function centerMoved(a: Center, b: Center): boolean {
  const latitude = (a.latitude + b.latitude) * Math.PI / 360;
  return Math.hypot((b.latitude - a.latitude) * 111_195, (b.longitude - a.longitude) * 111_195 * Math.cos(latitude)) >= 50;
}
function validCenter(center: Center): boolean {
  return Number.isFinite(center.latitude) && Math.abs(center.latitude) <= 90 &&
    Number.isFinite(center.longitude) && Math.abs(center.longitude) <= 180;
}
/** Nearby projection is called only after explicit consent. Route-only tracking never sends a center. */
export function adaptiveTracking(options: TrackingSocketOptions, direction: string, centers: Observable<Center>): Observable<AdaptiveVehicle[]> {
  return new Observable<AdaptiveVehicle[]>(subscriber => adaptiveTrackingView(options, direction, centers).subscribe({
    next: view => subscriber.next(view.vehicles), error: error => subscriber.error(error), complete: () => subscriber.complete(),
  }));
}

/** A valid empty snapshot differs from a connection outage; REST fallback needs that distinction. */
export function adaptiveTrackingView(options: TrackingSocketOptions, direction: string, centers?: Observable<Center>): Observable<AdaptiveTrackingView> {
  return new Observable(sub => {
    const nearby = centers !== undefined;
    let endpoint: URL;
    try {
      endpoint = new URL(options.endpoint ?? '');
      const api = new URL(options.apiBase, options.pageUrl);
      const trusted = options.trustedPreviewOrigin ? new URL(options.trustedPreviewOrigin) : undefined;
      if (api.protocol !== 'https:' || endpoint.protocol !== 'wss:' ||
          (api.host !== endpoint.host && !(trusted?.origin === endpoint.origin && trusted.protocol === 'wss:' &&
            trusted.pathname === '/' && !trusted.username && !trusted.password && !trusted.search && !trusted.hash)) ||
          endpoint.pathname !== api.pathname.replace(/\/$/, '') + '/ws' || endpoint.username || endpoint.password || endpoint.search || endpoint.hash) {
        sub.next({ status: 'unavailable', vehicles: [] }); sub.complete(); return;
      }
    } catch { sub.next({ status: 'unavailable', vehicles: [] }); sub.complete(); return; }
    let socket: WebSocket | undefined, center: Center | undefined, initial: Center | undefined;
    let version = 0;
    let deltaSequence: number | null = null;
    let baseline = false;
    let ready = false, connecting = false, terminated = false, previousAt = -Infinity, receivedAt = 0;
    let available = false, lastVisibleCount = 0;
    let attempt = 0;
    let rows: AdaptiveVehicle[] = [], retry: ReturnType<typeof setTimeout> | undefined;
    let handshake: ReturnType<typeof setTimeout> | undefined;
    const clear = (status: AdaptiveTrackingView['status']) => {
      rows = []; available = false; lastVisibleCount = 0; sub.next({ status, vehicles: [] });
    };
    const schedule = () => {
      if (terminated || sub.closed || retry !== undefined) return;
      retry = setTimeout(() => { retry = undefined; void connect(); }, Math.min(30_000, 2000 * 2 ** Math.min(4, attempt++)));
    };
    const close = (s: WebSocket, terminal: 'scope-lost' | 'unavailable' | false = false) => {
      if (socket !== s) return;
      socket = undefined; ready = false; baseline = false; clearTimeout(handshake);
      clear(terminal || 'unavailable'); s.close();
      if (terminal) { terminated = true; sub.complete(); } else schedule();
    };
    async function connect(): Promise<void> {
      if (connecting || socket || (nearby && !center) || terminated || sub.closed) return;
      connecting = true;
      try {
        const token = await options.token();
        if (terminated || sub.closed || (nearby && !center)) return;
        if (!token) { clear('scope-lost'); terminated = true; sub.complete(); return; }
        const s = (options.connect ?? ((url: string) => new WebSocket(url)))(endpoint.toString());
        socket = s; ready = false; version = 0; deltaSequence = null; baseline = false; previousAt = -Infinity; initial = center;
        handshake = setTimeout(() => close(s), 10_000);
        s.addEventListener('open', () => {
          if (socket !== s || sub.closed || (nearby && !center)) return;
          initial = center;
          try { s.send(JSON.stringify({ type: 'authenticate', token, scope: { kind: 'route-direction', id: direction, ...(nearby ? { center } : {}) }, capabilities: ['tracking-delta-v1'] })); }
          catch { close(s); }
        });
        s.addEventListener('message', event => {
          if (socket !== s || sub.closed || typeof event.data !== 'string' || event.data.length > 512 * 1024) return;
          try {
            const value = JSON.parse(event.data) as { availability?: unknown; type?: unknown; schemaVersion?: unknown; mode?: unknown; centerVersion?: unknown; delivery?: unknown; sequence?: unknown };
            if (!ready && value.type === 'ready' && value.schemaVersion === 1) {
              if (value.mode === 'poll') { close(s); return; } // REST fallback remains active while the gateway retries.
              if (value.mode === 'push') { ready = true; return; } // Require a full baseline before clearing the handshake timer.
            }
            if (!ready) return;
            if (typeof value.centerVersion !== 'number' || !Number.isInteger(value.centerVersion) || value.centerVersion < 0) { close(s); return; }
            if (value.centerVersion < version) return; // delayed previous geographic scope
            if (value.centerVersion !== version || value.schemaVersion !== 1) { close(s); return; }
            let snapshot: {vehicles: AdaptiveVehicle[]; snapshotAt: string};
            if (value.type === 'tracking-snapshot') {
              if (value.delivery === 'delta-v1') {
                if (baseline || value.sequence !== 0) { close(s); return; }
                deltaSequence = 0;
              } else if (value.delivery !== undefined || value.sequence !== undefined || deltaSequence !== null) { close(s); return; }
              snapshot = decodeAdaptive(value, direction, nearby);
              baseline = true;
            } else if (value.type === 'tracking-delta') {
              if (!baseline || deltaSequence === null || value.sequence !== deltaSequence + 1) { close(s); return; }
              snapshot = applyAdaptiveDelta(value, direction, rows, nearby);
              deltaSequence++;
            } else { close(s); return; }
            const at = Date.parse(snapshot.snapshotAt);
            if (at < previousAt) { close(s); return; }
            clearTimeout(handshake); attempt = 0;
            previousAt = at; receivedAt = performance.now(); rows = snapshot.vehicles;
            available = value.availability === 'AVAILABLE';
            emit(true);
          } catch { close(s); }
        });
        s.addEventListener('error', () => close(s));
        s.addEventListener('close', event => close(s, event.code === 1008 && event.reason !== 'Reauthenticate' ? 'scope-lost' : false));
      } catch { clear('unavailable'); schedule(); } finally { connecting = false; }
    }
    const emit = (force = false) => {
      const now = previousAt + performance.now() - receivedAt + 1000;
      const visible = available ? rows.filter(v => Math.min(Date.parse(v.availableUntil), Date.parse(v.position.fixTime) + 30_000) > now) : [];
      // Real frames always update; periodic expiry checks emit only on removal.
      // This avoids rebuilding the map and list every second between GPS fixes.
      if (force || visible.length !== lastVisibleCount) {
        lastVisibleCount = visible.length;
        sub.next({ status: available ? 'available' : 'unavailable', vehicles: visible });
      }
    };
    clear('connecting');
    const centersSub = centers?.subscribe(next => {
      if (!validCenter(next)) { center = undefined; clear('unavailable'); if(socket)close(socket, 'unavailable'); return; }
      center = next;
      if (!socket && !retry) void connect();
    });
    if (!nearby) void connect();
    const updates = setInterval(() => {
      const s = socket;
      if (ready && baseline && center && initial && s && centerMoved(initial, center)) {
        try { s.send(JSON.stringify({ type: 'update-center', center })); version++; deltaSequence = null; baseline = false; initial = center; clear('connecting'); handshake = setTimeout(() => close(s), 10_000); } catch { close(s); }
      }
      if (baseline && available && rows.length) emit();
    }, 1100);
    return () => { terminated = true; centersSub?.unsubscribe(); clearTimeout(retry); clearTimeout(handshake); clearInterval(updates); const s=socket; socket=undefined; s?.close(); };
  });
}
