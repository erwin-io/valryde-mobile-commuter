import { TestBed } from '@angular/core/testing';
import { GEOLOCATION, LocationService, locationFailureMessage } from './location.service';

describe('LocationService', () => {
  function setup(geolocation: { getCurrentPosition?: () => Promise<unknown>; permission?: string; coarsePermission?: string }) {
    TestBed.configureTestingModule({
      providers: [
        {
          provide: GEOLOCATION,
          useValue: {
            getCurrentPosition: geolocation.getCurrentPosition ?? (() => Promise.reject(new Error())),
            checkPermissions: () =>
              geolocation.permission
                ? Promise.resolve({ location: geolocation.permission, coarseLocation: geolocation.coarsePermission ?? geolocation.permission })
                : Promise.reject(new Error('location services disabled')),
          },
        },
      ],
    });
    return TestBed.inject(LocationService);
  }

  it('returns WGS84 [longitude, latitude] when located', async () => {
    const service = setup({
      getCurrentPosition: () => Promise.resolve({ coords: { latitude: 14.6, longitude: 121.0 } }),
      permission: 'granted',
    });
    expect(await service.locate()).toEqual({ kind: 'located', position: [121.0, 14.6] });
  });

  it('reports denied when the request fails and permission is denied', async () => {
    const service = setup({ permission: 'denied' });
    expect(await service.locate()).toEqual({ kind: 'denied' });
  });

  it('reports unavailable for timeouts or disabled location services', async () => {
    expect(await setup({ permission: 'prompt' }).locate()).toEqual({ kind: 'unavailable' });
    TestBed.resetTestingModule();
    expect(await setup({}).locate()).toEqual({ kind: 'unavailable' });
  });

  it('rejects non-finite and out-of-range coordinates', async () => {
    const service = setup({
      getCurrentPosition: () => Promise.resolve({ coords: { latitude: 95, longitude: Number.NaN } }),
      permission: 'granted',
    });
    expect(await service.locate()).toEqual({ kind: 'unavailable' });
  });

  it('treats a permission check failure as not granted', async () => {
    expect(await setup({}).isGranted()).toBe(false);
    TestBed.resetTestingModule();
    expect(await setup({ permission: 'granted' }).isGranted()).toBe(true);
  });

  it('requests precise location on the first explicit locate with a cold-start timeout', async () => {
    const getCurrentPosition = vi.fn().mockResolvedValue({ coords: { longitude: 123.9, latitude: 10.3 } });
    const service = setup({ permission: 'prompt', getCurrentPosition });
    expect(await service.locate()).toEqual({ kind: 'located', position: [123.9, 10.3] });
    expect(getCurrentPosition).toHaveBeenCalledWith({ enableHighAccuracy: true, timeout: 20_000, maximumAge: 60_000 });
  });

  it('honors an approximate-only permission and never prompts for more accuracy', async () => {
    const getCurrentPosition = vi.fn().mockResolvedValue({ coords: { longitude: 123.9, latitude: 10.3 } });
    const service = setup({ permission: 'denied', coarsePermission: 'granted', getCurrentPosition });
    expect(await service.isGranted()).toBe(true);
    expect(await service.locate()).toMatchObject({ kind: 'located' });
    expect(getCurrentPosition).toHaveBeenCalledWith({ enableHighAccuracy: false, timeout: 20_000, maximumAge: 60_000 });
  });

  it('uses exactly one bounded lower-accuracy retry when precise GPS times out', async () => {
    const getCurrentPosition = vi.fn()
      .mockRejectedValueOnce({ code: 'OS-PLUG-GLOC-0010' })
      .mockResolvedValueOnce({ coords: { longitude: 123.9, latitude: 10.3 } });
    const service = setup({ permission: 'granted', getCurrentPosition });
    expect(await service.locate()).toMatchObject({ kind: 'located' });
    expect(getCurrentPosition).toHaveBeenCalledTimes(2);
    expect(getCurrentPosition).toHaveBeenLastCalledWith({ enableHighAccuracy: false, timeout: 10_000, maximumAge: 60_000 });
  });

  it('does not retry when permissions are refused or device location is disabled', async () => {
    const getCurrentPosition = vi.fn().mockRejectedValue({ code: 'OS-PLUG-GLOC-0007' });
    const service = setup({ getCurrentPosition });
    const result = await service.locate();
    expect(result).toEqual({ kind: 'unavailable', reason: 'disabled' });
    expect(locationFailureMessage(result)).toContain('Turn on Location');
    expect(getCurrentPosition).toHaveBeenCalledTimes(1);
    TestBed.resetTestingModule();
    getCurrentPosition.mockClear().mockRejectedValue({ code: 'OS-PLUG-GLOC-0003' });
    expect(await setup({ permission: 'denied', getCurrentPosition }).locate()).toEqual({ kind: 'denied' });
    expect(getCurrentPosition).toHaveBeenCalledTimes(1);
  });

  it('reports provider errors distinctly, without looping or claiming permission denial', async () => {
    const getCurrentPosition = vi.fn().mockRejectedValue({ code: 'OS-PLUG-GLOC-0016' });
    const result = await setup({ permission: 'denied', coarsePermission: 'granted', getCurrentPosition }).locate();
    expect(result).toEqual({ kind: 'unavailable', reason: 'provider' });
    expect(locationFailureMessage(result)).toContain('location accuracy');
    expect(getCurrentPosition).toHaveBeenCalledTimes(1);
  });

  describe('watch (follow mode)', () => {
    type Callback = (position: { coords: { latitude: number; longitude: number } } | null, error?: unknown) => void;

    function setupWatch(permission = 'granted') {
      const state: { callback?: Callback; cleared: string[] } = { cleared: [] };
      TestBed.resetTestingModule();
      TestBed.configureTestingModule({
        providers: [
          {
            provide: GEOLOCATION,
            useValue: {
              checkPermissions: () => Promise.resolve({ location: permission, coarseLocation: permission }),
              watchPosition: (_options: unknown, callback: Callback) => {
                state.callback = callback;
                return Promise.resolve('watch-1');
              },
              clearWatch: ({ id }: { id: string }) => {
                state.cleared.push(id);
                return Promise.resolve();
              },
            },
          },
        ],
      });
      return { service: TestBed.inject(LocationService), state };
    }

    it('delivers [longitude, latitude] updates until stopped, then clears the watch', async () => {
      const { service, state } = setupWatch();
      const positions: unknown[] = [];
      const stop = await service.watch((p) => positions.push(p), vi.fn());
      state.callback?.({ coords: { latitude: 10.31, longitude: 123.89 } });
      stop();
      state.callback?.({ coords: { latitude: 10.4, longitude: 123.9 } });
      expect(positions).toEqual([[123.89, 10.31]]);
      expect(state.cleared).toEqual(['watch-1']);
    });

    it('clears a watch only once when stop is repeated', async () => {
      const { service, state } = setupWatch();
      const stop = await service.watch(vi.fn(), vi.fn());
      stop();
      stop();
      expect(state.cleared).toEqual(['watch-1']);
    });

    it('stops and reports unavailable for an invalid coordinate update', async () => {
      const { service, state } = setupWatch();
      const onError = vi.fn();
      const onPosition = vi.fn();
      await service.watch(onPosition, onError);
      state.callback?.({ coords: { latitude: 10.31, longitude: Number.POSITIVE_INFINITY } });
      expect(onPosition).not.toHaveBeenCalled();
      expect(onError).toHaveBeenCalledWith({ kind: 'unavailable' });
      expect(state.cleared).toEqual(['watch-1']);
    });

    it('reports a denied watch once and stops it', async () => {
      const { service, state } = setupWatch('denied');
      const onError = vi.fn();
      await service.watch(vi.fn(), onError);
      state.callback?.(null, new Error('denied'));
      await new Promise((resolve) => setTimeout(resolve));
      expect(onError).toHaveBeenCalledWith({ kind: 'denied' });
      expect(state.cleared).toEqual(['watch-1']);
    });
  });
});
