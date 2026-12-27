import '@angular/compiler';
import { HttpErrorResponse } from '@angular/common/http';
import { type Observable, of, throwError } from 'rxjs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { decodeSnapshot, scopedTracking, type TrackingView } from './scoped-mobile-tracking';

const id = 'a1111111-1111-4111-8111-111111111111';
const jeepney = 'a2222222-2222-4222-8222-222222222222';
const now = '2026-12-22T04:20:00Z';
const position = { latitude: 10.31, longitude: 123.9, heading: 42, fixTime: now };
const v = { jeepneyId: jeepney, directionId: id, routeCompliance: 'ON_ROUTE',
  position, availableUntil: '2026-12-22T04:20:04Z' };
const payload = { schemaVersion: 1, availability: 'AVAILABLE', scope: { kind: 'route-direction', id },
  snapshotAt: now, vehicles: [v] };
describe('scoped REST tracking', () => {
  afterEach(() => vi.useRealTimers());
  it('allowlists DTO fields and rejects cross-scope, duplicate and future coordinates', () => {
    expect(decodeSnapshot({ ...payload, vehicles: [{ ...v, plate: 'SECRET' }] }, 'route-direction', id).vehicles)
      .toEqual([v]);
    expect(() => decodeSnapshot(payload, 'fleet-group', id)).toThrow();
    expect(() => decodeSnapshot({ ...payload, vehicles: [v, v] }, 'route-direction', id)).toThrow();
    expect(() => decodeSnapshot({ ...payload, vehicles: [{ ...v, position: { ...position, fixTime: '2026-12-22T04:21:00Z' } }] }, 'route-direction', id)).toThrow();
  });
  it('retains only valid public plate/color fields and no private identities', () => {
    const publicFixture = { ...v, plateNo: 'SYN-001', colorHex: '#44AABB', operatorName: 'private', providerId: 'private', driverName: 'private' };
    expect(decodeSnapshot({...payload, vehicles:[publicFixture]}, 'route-direction', id).vehicles).toEqual([{ ...v, plateNo: 'SYN-001', colorHex: '#44AABB' }]);
    expect(decodeSnapshot({...payload,vehicles:[{...publicFixture,plateNo: ' ', colorHex:'not-a-color'}]},'route-direction',id).vehicles).toEqual([v]);
    expect(decodeSnapshot({...payload,scope:{kind:'fleet-group',id},vehicles:[publicFixture]},'fleet-group',id).vehicles).toEqual([v]);
  });
  it('accepts both directions and unconfirmed corridor rows only for the authorized route', () => {
    const scope = {kind:'route',id};
    const known = {...v, routeId:id};
    const uncertain = {...known, directionId:null, routeCompliance:'UNKNOWN'};
    expect(decodeSnapshot({...payload,scope,vehicles:[known]},'route',id).vehicles).toEqual([known]);
    expect(decodeSnapshot({...payload,scope,vehicles:[uncertain]},'route',id).vehicles).toEqual([uncertain]);
    for (const invalid of [{...known,routeId:jeepney},{...known,routeCompliance:'OFF_ROUTE'},{...known,routeCompliance:'UNKNOWN'},{...known,directionId:null}]) {
      expect(()=>decodeSnapshot({...payload,scope,vehicles:[invalid]},'route',id)).toThrow();
    }
  });
  it('passes optional finite measured speed only for authorized route scope, preserving zero', () => {
    const scope={kind:'route',id};
    for (const speed of [0,1.5,36,300]) {
      const row={...v,routeId:id,position:{...position,speedKph:speed}};
      expect(decodeSnapshot({...payload,scope,vehicles:[row]},'route',id).vehicles[0]?.position.speedKph).toBe(speed);
    }
    for (const speed of [undefined,null,-1,301,'36',NaN,Infinity]) {
      const row={...v,routeId:id,position:{...position,speedKph:speed}};
      expect(decodeSnapshot({...payload,scope,vehicles:[row]},'route',id).vehicles[0]?.position.speedKph).toBeUndefined();
    }
    expect(decodeSnapshot({...payload,vehicles:[{...v,position:{...position,speedKph:36}}]},'route-direction',id).vehicles[0]?.position.speedKph).toBeUndefined();
  });

  it('clears expired positions locally and stops polling permanently after permission loss', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'setInterval', 'clearTimeout', 'clearInterval', 'performance'] });
    const seen: TrackingView[] = [];
    const load = vi.fn<() => Observable<unknown>>();
    load.mockImplementationOnce(() => of(payload));
    load.mockImplementation(() => throwError(() => new HttpErrorResponse({ status: 403 })));
    const sub = scopedTracking(load, 'route-direction', id).subscribe(view => seen.push(view));
    await vi.advanceTimersByTimeAsync(1);
    expect(seen.at(-1)?.vehicles).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(4000);
    expect(seen.at(-1)?.vehicles).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(seen.at(-1)?.status).toBe('scope-lost');
    expect(load).toHaveBeenCalledTimes(2);
    expect(sub.closed).toBe(true);
  });
});
