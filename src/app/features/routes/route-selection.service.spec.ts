import { HttpErrorResponse } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { Subject } from 'rxjs';
import { ConnectivityService } from '../../core/connectivity.service';
import { RouteCacheService } from './route-cache.service';
import { RouteSelectionService } from './route-selection.service';
import { direction, transitRoute } from './test-fixtures';
import { TransitRoute, TransitRoutesService } from './transit-routes.service';

describe('RouteSelectionService', () => {
  let responses: Subject<TransitRoute>[];
  let selection: RouteSelectionService;
  const get = vi.fn();
  const online = signal(true);

  beforeEach(() => {
    responses = [];
    online.set(true);
    get.mockReset().mockImplementation(() => {
      const s = new Subject<TransitRoute>();
      responses.push(s);
      return s;
    });
    TestBed.configureTestingModule({
      providers: [
        RouteSelectionService,
        { provide: TransitRoutesService, useValue: { get } },
        { provide: ConnectivityService, useValue: { online } },
      ],
    });
    selection = TestBed.inject(RouteSelectionService);
  });

  const twoWay = transitRoute({
    directions: [
      direction({ id: 'out', directionLabel: 'Outbound' }),
      direction({
        id: 'in',
        directionLabel: 'Inbound',
        originName: 'IT Park',
        destinationName: 'Carbon Market',
      }),
    ],
  });

  it('reconciles an offline saved detail on reconnect and preserves the selected direction', () => {
    vi.spyOn(TestBed.inject(RouteCacheService), 'detail').mockReturnValue({
      value: twoWay,
      savedAt: 123,
    });
    online.set(false);
    TestBed.tick();
    selection.select('route-1', 'in');
    responses[0].error(new HttpErrorResponse({ status: 0 }));
    expect(selection.state()).toMatchObject({ status: 'ready', savedAt: 123 });
    online.set(true);
    TestBed.tick();
    expect(get).toHaveBeenCalledTimes(2);
    responses[1].next(twoWay);
    expect(selection.state()).toEqual({ status: 'ready', route: twoWay });
    expect(selection.direction()?.id).toBe('in');
  });

  it('does not loop while the browser is online but the API is unreachable', () => {
    vi.spyOn(TestBed.inject(RouteCacheService), 'detail').mockReturnValue({
      value: twoWay,
      savedAt: 123,
    });
    online.set(false);
    TestBed.tick();
    selection.select('route-1', 'in');
    responses[0].error(new HttpErrorResponse({ status: 0 }));
    online.set(true);
    TestBed.tick();
    expect(get).toHaveBeenCalledTimes(2);
    responses[1].error(new HttpErrorResponse({ status: 0 }));
    TestBed.tick();
    expect(get).toHaveBeenCalledTimes(2);
    expect(selection.state()).toMatchObject({ status: 'ready', savedAt: 123 });
  });

  it('loads the route, defaults to the first direction and builds a colored line', () => {
    selection.select('route-1', null);
    expect(selection.state()).toEqual({ status: 'loading' });
    responses[0].next(twoWay);

    expect(selection.direction()?.id).toBe('out');
    expect(selection.line()).toEqual({
      id: 'out',
      revision: twoWay.directions[0].updatedAt,
      coordinates: twoWay.directions[0].geometry.coordinates,
      color: '#1E3A8A',
    });
  });

  it('switches direction without refetching and does not silently select a withdrawn slot', () => {
    selection.select('route-1', null);
    responses[0].next(twoWay);
    selection.select('route-1', 'in');
    expect(selection.direction()?.id).toBe('in');
    expect(get).toHaveBeenCalledOnce();
    selection.select('route-1', 'stale-id');
    expect(selection.direction()).toBeNull();
    expect(selection.line()).toBeNull();
  });

  it('refreshes a previously live selected direction on reentry, retaining its stable ID and replacing geometry', () => {
    selection.select('route-1', 'in');
    responses[0].next(twoWay);
    selection.deactivate();
    selection.activate();
    expect(selection.state()).toEqual({ status: 'loading' });
    expect(selection.line()).toBeNull();
    expect(selection.revalidating()).toBe(true);
    selection.revalidate();
    expect(get).toHaveBeenCalledTimes(2);
    const changed = { ...twoWay, directions: [twoWay.directions[0], {
      ...twoWay.directions[1], updatedAt: '2026-12-25T00:00:00Z',
      geometry: { type: 'LineString' as const, coordinates: [[123.8, 10.3], [123.9, 10.4]] as [number, number][] },
    }]};
    responses[1].next(changed);
    expect(selection.direction()?.id).toBe('in');
    expect(selection.line()?.coordinates).toEqual(changed.directions[1].geometry.coordinates);
    expect(selection.line()?.revision).toBe('2026-12-25T00:00:00Z');
    expect(selection.revalidating()).toBe(false);
  });

  it('keeps a previously displayed default slot even when the refreshed plan reorders its directions', () => {
    selection.select('route-1', null);
    responses[0].next(twoWay);
    expect(selection.direction()?.id).toBe('out');
    selection.retry();
    responses[1].next({ ...twoWay, directions: [twoWay.directions[1], twoWay.directions[0]] });
    expect(selection.direction()?.id).toBe('out');
  });

  it('does a single fresh request for a previously live route on real reconnect, never while hidden', () => {
    selection.select('route-1', 'out');
    responses[0].next(twoWay);
    online.set(false); TestBed.tick();
    online.set(true); TestBed.tick();
    expect(get).toHaveBeenCalledTimes(2);
    responses[1].next(twoWay);
    selection.deactivate();
    online.set(false); TestBed.tick();
    online.set(true); TestBed.tick();
    expect(get).toHaveBeenCalledTimes(2);
    selection.activate();
    expect(get).toHaveBeenCalledTimes(3);
  });

  it('does not reuse a stale response after leaving while revalidating', () => {
    selection.select('route-1', 'out');
    responses[0].next(twoWay);
    selection.retry();
    selection.deactivate();
    expect(responses[1].observed).toBe(false);
    selection.activate();
    responses[1].next(twoWay);
    expect(selection.state()).toEqual({ status: 'loading' });
    responses[2].next({ ...twoWay, directions: [] });
    expect(selection.direction()).toBeNull();
    expect(selection.line()).toBeNull();
  });

  it('reports no line for geometry the map must not draw', () => {
    selection.select('route-1', null);
    responses[0].next(
      transitRoute({
        directions: [direction({ geometry: { type: 'LineString', coordinates: [[1, 2]] } })],
      }),
    );
    expect(selection.direction()).not.toBeNull();
    expect(selection.line()).toBeNull();
  });

  it('maps errors, retries the same route, and clears on deselect', () => {
    selection.select('route-1', null);
    responses[0].error(new HttpErrorResponse({ status: 404 }));
    expect(selection.state()).toEqual({
      status: 'error',
      failure: { kind: 'not-found', requestId: undefined },
    });

    selection.retry();
    expect(get).toHaveBeenLastCalledWith('route-1');
    expect(selection.state()).toEqual({ status: 'loading' });

    selection.select(null, null);
    expect(selection.state()).toBeNull();
    expect(selection.line()).toBeNull();
  });

  it('treats a rejected route id (400, e.g. a malformed deep link) as not found', () => {
    selection.select('not-a-uuid', null);
    responses[0].error(
      new HttpErrorResponse({
        status: 400,
        error: { error: { code: 'VALIDATION_ERROR', requestId: 'r1' } },
      }),
    );
    expect(selection.state()).toEqual({
      status: 'error',
      failure: { kind: 'not-found', requestId: 'r1' },
    });
  });

  it('ignores a slow response for a route the user already left', () => {
    selection.select('route-1', null);
    selection.select('route-2', null);
    expect(responses[0].observed).toBe(false);
    responses[0].next(transitRoute({ id: 'route-1' }));
    expect(selection.state()).toEqual({ status: 'loading' });
  });

  it('releases an unfinished detail request when its injector is destroyed', () => {
    selection.select('route-1', null);
    expect(responses[0].observed).toBe(true);
    TestBed.resetTestingModule();
    expect(responses[0].observed).toBe(false);
  });
});
