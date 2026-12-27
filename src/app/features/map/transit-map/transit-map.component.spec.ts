import { TestBed } from '@angular/core/testing';
import { MAP_FACTORY, RouteLine, TransitMapComponent } from './transit-map.component';

class FakeMap {
  handlers: Record<string, (event?: unknown) => void> = {};
  removed = false;
  /** Last GeoJSON written to each source id. */
  data: Record<string, { features: unknown[] }> = {};
  easeTo = vi.fn();
  fitBounds = vi.fn();
  setPaintProperty = vi.fn();
  addSource = vi.fn();
  addControl = vi.fn();
  addLayer = vi.fn();
  addImage = vi.fn();
  getBounds = vi.fn(() => ({ getWest: () => 123.8, getSouth: () => 10.2, getEast: () => 123.95, getNorth: () => 10.4 }));
  queryRenderedFeatures = vi.fn((): { properties: Record<string, unknown> }[] => []);
  resize = vi.fn();
  stop = vi.fn();
  on(event: string, handler: (event?: unknown) => void) {
    this.handlers[event] = handler;
    return this;
  }
  remove() {
    this.removed = true;
  }
  getSource(id: string) {
    return { setData: (d: { features: unknown[] }) => (this.data[id] = d) };
  }
  emit(event: string, payload?: unknown) {
    this.handlers[event]?.(payload);
  }
}

describe('TransitMapComponent', () => {
  // jsdom has no layout or ResizeObserver: tests control the container size and fire resize callbacks.
  let resizeCallbacks: (() => void)[];
  let size: { width: number; height: number };
  const originalResizeObserver = globalThis.ResizeObserver;

  beforeAll(() => {
    globalThis.ResizeObserver = class {
      constructor(callback: () => void) {
        resizeCallbacks.push(callback);
      }
      observe() {}
      disconnect() {}
      unobserve() {}
    } as unknown as typeof ResizeObserver;
    Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => size.width });
    Object.defineProperty(HTMLElement.prototype, 'clientHeight', { configurable: true, get: () => size.height });
  });

  afterAll(() => {
    globalThis.ResizeObserver = originalResizeObserver;
    delete (HTMLElement.prototype as { clientWidth?: number }).clientWidth;
    delete (HTMLElement.prototype as { clientHeight?: number }).clientHeight;
  });

  beforeEach(() => {
    resizeCallbacks = [];
    size = { width: 390, height: 788 };
  });

  let maps: FakeMap[];

  async function render() {
    maps = [];
    TestBed.configureTestingModule({
      providers: [
        {
          provide: MAP_FACTORY,
          useValue: () => {
            const map = new FakeMap();
            maps.push(map);
            return map;
          },
        },
      ],
    });
    const fixture = TestBed.createComponent(TransitMapComponent);
    fixture.componentRef.setInput('styleUrl', 'https://example.test/style.json');
    fixture.componentRef.setInput('center', [121, 14.6]);
    fixture.componentRef.setInput('zoom', 11);
    fixture.autoDetectChanges();
    await fixture.whenStable();
    return fixture;
  }

  it('shows loading until the style loads, then adds route and user-location layers', async () => {
    const fixture = await render();
    expect(fixture.componentInstance.state()).toBe('initializing');
    expect(fixture.nativeElement.textContent).toContain('Loading map');

    maps[0].emit('load');
    await fixture.whenStable();

    expect(fixture.componentInstance.state()).toBe('ready');
    const layerIds = maps[0].addLayer.mock.calls.map(([layer]) => layer.id);
    // The user-location dot is added last so it draws above the route line.
    expect(layerIds).toEqual(['valryde-route-casing', 'valryde-route-line', 'valryde-route-arrows', 'valryde-route-endpoints', 'valryde-route-endpoints-label', 'valryde-adaptive-vehicles', 'valryde-jeepney-details', 'valryde-vehicle-label', 'valryde-selected-place', 'valryde-selected-place-label', 'valryde-user-location']);
    expect(maps[0].addImage).toHaveBeenCalledWith('valryde-jeepney', expect.objectContaining({width: 64, height: 64}), { sdf: true });
    expect(maps[0].addImage).toHaveBeenCalledWith('valryde-jeepney-details', expect.objectContaining({width: 64, height: 64}), { sdf: false });
    const body = maps[0].addLayer.mock.calls.find(([layer]) => layer.id === 'valryde-adaptive-vehicles')![0];
    const details = maps[0].addLayer.mock.calls.find(([layer]) => layer.id === 'valryde-jeepney-details')![0];
    expect(body.layout).toEqual({...details.layout, 'icon-image':'valryde-jeepney'});
    expect(body.paint['icon-color']).toEqual(['get','color']);
    expect(details.paint).not.toHaveProperty('icon-color');
    expect(details.paint['icon-opacity']).toEqual(body.paint['icon-opacity']);
    expect(body.layout['icon-rotate']).toEqual(['get','heading']);
    expect(body.layout['icon-pitch-alignment']).toBe('map');
    expect(maps[0].addImage).toHaveBeenCalledWith('valryde-direction-arrow', expect.objectContaining({width: 48, height: 48}), { sdf: true });
    expect(fixture.nativeElement.textContent).not.toContain('Loading map');
  });

  it('explains an initial style failure and recreates the map on retry', async () => {
    const fixture = await render();
    maps[0].emit('error');
    await fixture.whenStable();

    expect(fixture.componentInstance.state()).toBe('style-error');
    expect(maps[0].removed).toBe(true);
    expect(fixture.nativeElement.textContent).toContain('The map couldn’t load');

    fixture.componentInstance.retry();
    expect(maps).toHaveLength(2);
    expect(fixture.componentInstance.state()).toBe('initializing');
  });

  it('ignores late events from a map that was replaced by retry', async () => {
    const fixture = await render();
    maps[0].emit('error');
    fixture.componentInstance.retry();

    maps[0].emit('load');
    maps[0].emit('dragstart', { originalEvent: new Event('touchstart') });
    await fixture.whenStable();

    expect(maps[0].addSource).not.toHaveBeenCalled();
    expect(fixture.componentInstance.state()).toBe('initializing');
  });

  it('ignores recoverable errors after the map is ready', async () => {
    const fixture = await render();
    maps[0].emit('load');
    maps[0].emit('error');
    expect(fixture.componentInstance.state()).toBe('ready');
    expect(maps[0].removed).toBe(false);
  });

  it('renders the user location as a GeoJSON point once ready', async () => {
    const fixture = await render();
    maps[0].emit('load');
    fixture.componentRef.setInput('userLocation', [121.05, 14.55]);
    await fixture.whenStable();

    expect(maps[0].data['valryde-user-location'].features).toEqual([
      expect.objectContaining({ geometry: { type: 'Point', coordinates: [121.05, 14.55] } }),
    ]);
  });

  it('renders live and estimated scope markers and clears them when the feed stops', async () => {
    const fixture = await render();
    maps[0].emit('load');
    const p = {latitude:10.31,longitude:123.91,heading:0,fixTime:'2026-12-22T00:00:00.000Z'};
    const base={directionId:'test-scope',routeCompliance:'ON_ROUTE',availableUntil:'2026-12-22T00:00:30.000Z'};
    fixture.componentRef.setInput('vehicles',[
      {...base,jeepneyId:'near',tier:'live',distanceMeters:150,position:p},
      {...base,jeepneyId:'far',tier:'estimated',distanceMeters:3500,position:{...p,longitude:123.95}},
    ]);
    await fixture.whenStable();
    expect(maps[0].data['valryde-adaptive-vehicles'].features).toEqual([
      expect.objectContaining({properties:expect.objectContaining({tier:'live'}),geometry:{type:'Point',coordinates:[123.91,10.31]}}),
      expect.objectContaining({properties:expect.objectContaining({tier:'estimated'}),geometry:{type:'Point',coordinates:[123.95,10.31]}}),
    ]);
    fixture.componentRef.setInput('vehicles',[]);
    await fixture.whenStable();
    expect(maps[0].data['valryde-adaptive-vehicles'].features).toEqual([]);
  });

  it('renders a labeled estimated point on one shared tick, stops on reduced motion and clears on hiding', async () => {
    let preferenceChange: ((event: MediaQueryListEvent) => void) | undefined;
    vi.stubGlobal('matchMedia', () => ({
      matches: false, addEventListener: (_type: string, callback: (event: MediaQueryListEvent) => void) => { preferenceChange = callback; },
      removeEventListener: () => undefined,
    }));
    const fixture = await render();
    maps[0].emit('load');
    await fixture.whenStable();
    let frame: FrameRequestCallback | undefined;
    const request = vi.spyOn(window,'requestAnimationFrame').mockImplementation(callback => { frame=callback; return 7; });
    const cancel = vi.spyOn(window,'cancelAnimationFrame').mockImplementation(() => undefined);
    try {
      const estimates = vi.fn();
      fixture.componentInstance.markerEstimates.subscribe(estimates);
      fixture.componentRef.setInput('routeCode','01K');
      fixture.componentRef.setInput('routeLines',[{id:'direction',coordinates:[[123.89,10.31],[123.93,10.31]],revision:'one',color:'#123456'}]);
      const position={latitude:10.31,longitude:123.91,heading:90,fixTime:'2026-12-23T00:00:00Z',speedKph:36};
      fixture.componentRef.setInput('vehicles',[{jeepneyId:'near',directionId:'direction',routeId:'route',routeCompliance:'ON_ROUTE',
        availableUntil:'2026-12-23T00:00:30Z',tier:'live',position,predictionUntilMs:performance.now()+9000}]);
      await fixture.whenStable();
      expect(frame).toBeDefined();
      frame!(performance.now()+800);
      expect(maps[0].data['valryde-adaptive-vehicles'].features[0]).toMatchObject({id:'near',properties:{tier:'prediction',label:'01K'}});
      expect(estimates).toHaveBeenCalledWith(['near']);
      preferenceChange!({matches:true} as MediaQueryListEvent);
      await fixture.whenStable();
      expect(maps[0].data['valryde-adaptive-vehicles'].features[0]).toMatchObject({properties:{tier:'live'},geometry:{coordinates:[123.91,10.31]}});
      expect(estimates).toHaveBeenLastCalledWith([]);
      fixture.componentRef.setInput('active',false);
      await fixture.whenStable();
      expect(maps[0].data['valryde-adaptive-vehicles'].features).toEqual([]);
      expect(cancel).toHaveBeenCalled();
    } finally {
      request.mockRestore();cancel.mockRestore();vi.unstubAllGlobals();
      fixture.destroy();
    }
  });

  it('renders registered color and route code and emits only the selected authorized marker', async () => {
    const fixture = await render();
    maps[0].emit('load');
    fixture.componentRef.setInput('routeCode', '01K');
    fixture.componentRef.setInput('selectedVehicleId', 'near');
    fixture.componentRef.setInput('vehicles', [{
      directionId:'direction', routeCompliance:'ON_ROUTE', availableUntil:'2026-12-23T00:00:30Z',
      jeepneyId:'near', tier:'snapshot', plateNo:'SYN-101', colorHex:'#FA0100',
      position:{latitude:10.31,longitude:123.91,heading:90,fixTime:'2026-12-23T00:00:00Z'}
    }]);
    await fixture.whenStable();
    expect(maps[0].data['valryde-adaptive-vehicles'].features).toEqual([expect.objectContaining({
      properties: {jeepneyId:'near',tier:'snapshot',color:'#FA0100',selected:true,label:'01K',heading:90},
      geometry: {type:'Point',coordinates:[123.91,10.31]},
    })]);
    const selected = vi.fn();
    fixture.componentInstance.vehicleSelected.subscribe(selected);
    maps[0].queryRenderedFeatures.mockReturnValue([{properties:{jeepneyId:'unrelated'}}]);
    maps[0].emit('click',{point:{x:100,y:100}});
    expect(selected).not.toHaveBeenCalled();
    maps[0].queryRenderedFeatures.mockReturnValue([{properties:{jeepneyId:'near'}}]);
    maps[0].emit('click',{point:{x:100,y:100}});
    expect(selected).toHaveBeenCalledWith('near');
  });

  const line: RouteLine = {
    id: 'dir-1',
    coordinates: [
      [123.86, 10.26],
      [123.9, 10.3],
      [123.88, 10.31],
    ],
    color: '#43A047',
  };

  it('draws the official line in the route color and fits it once, above the sheet inset', async () => {
    const fixture = await render();
    fixture.componentRef.setInput('bottomInset', 400);
    fixture.componentRef.setInput('routeLine', line);
    maps[0].emit('load');
    await fixture.whenStable();

    expect(maps[0].data['valryde-route'].features).toEqual([
      expect.objectContaining({ geometry: { type: 'LineString', coordinates: line.coordinates } }),
    ]);
    expect(maps[0].setPaintProperty).toHaveBeenCalledWith('valryde-route-line', 'line-color', '#43A047');
    expect(maps[0].data['valryde-route-endpoints'].features).toEqual([
      expect.objectContaining({properties:{label:'A',color:'#43A047'}, geometry:{type:'Point',coordinates:[123.86,10.26]}}),
      expect.objectContaining({properties:{label:'B',color:'#43A047'}, geometry:{type:'Point',coordinates:[123.88,10.31]}}),
    ]);
    expect(maps[0].fitBounds).toHaveBeenCalledOnce();
    const [bounds, options] = maps[0].fitBounds.mock.calls[0];
    expect(bounds).toEqual([
      [123.86, 10.26],
      [123.9, 10.31],
    ]);
    expect(options.padding.bottom).toBe(432);

    // Same direction again (e.g. a re-emitted input) must not move the camera the user may have panned.
    fixture.componentRef.setInput('routeLine', { ...line });
    await fixture.whenStable();
    expect(maps[0].fitBounds).toHaveBeenCalledOnce();

    // Only the explicit All-route action may refit an unchanged route.
    fixture.componentRef.setInput('routeFitRequest', 1);
    await fixture.whenStable();
    expect(maps[0].fitBounds).toHaveBeenCalledTimes(2);
    fixture.componentRef.setInput('routeLine', { ...line });
    await fixture.whenStable();
    expect(maps[0].fitBounds).toHaveBeenCalledTimes(2);
  });

  it('hides the route during revalidation, fits a changed same-ID revision once, and preserves pan for unchanged revision', async () => {
    const fixture = await render();
    const first = { ...line, revision: '2026-12-25T00:00:00Z' };
    fixture.componentRef.setInput('routeLine', first);
    maps[0].emit('load');
    await fixture.whenStable();
    fixture.componentRef.setInput('routeRevalidating', true);
    fixture.componentRef.setInput('routeLine', null);
    await fixture.whenStable();
    expect(maps[0].data['valryde-route'].features).toEqual([]);
    fixture.componentRef.setInput('routeLine', { ...first });
    fixture.componentRef.setInput('routeRevalidating', false);
    await fixture.whenStable();
    expect(maps[0].fitBounds).toHaveBeenCalledOnce();
    const changed: RouteLine = { ...first, revision: '2026-12-25T01:00:00Z', coordinates: [[123.86, 10.26], [123.92, 10.34]] };
    fixture.componentRef.setInput('routeLine', changed);
    await fixture.whenStable();
    expect(maps[0].data['valryde-route'].features).toEqual([expect.objectContaining({ geometry: { type: 'LineString', coordinates: changed.coordinates } })]);
    expect(maps[0].fitBounds).toHaveBeenCalledTimes(2);
  });

  it('defers the fit while the map tab is hidden, then fits once it has a size', async () => {
    size = { width: 0, height: 0 };
    const fixture = await render();
    maps[0].emit('load');
    fixture.componentRef.setInput('routeLine', line);
    await fixture.whenStable();
    expect(maps[0].data['valryde-route'].features).toHaveLength(1);
    expect(maps[0].fitBounds).not.toHaveBeenCalled();

    size = { width: 390, height: 788 };
    resizeCallbacks.forEach((callback) => callback());
    expect(maps[0].fitBounds).toHaveBeenCalledOnce();
    resizeCallbacks.forEach((callback) => callback());
    expect(maps[0].fitBounds).toHaveBeenCalledOnce();
  });

  it('clears the line when the selection is removed', async () => {
    const fixture = await render();
    fixture.componentRef.setInput('routeLine', line);
    maps[0].emit('load');
    await fixture.whenStable();
    fixture.componentRef.setInput('routeLine', null);
    await fixture.whenStable();
    expect(maps[0].data['valryde-route'].features).toEqual([]);
    expect(maps[0].data['valryde-route-endpoints'].features).toEqual([]);
  });

  it('reads viewport only on request and fits a selected place to its supplied bounds without tracking', async () => {
    const fixture = await render();
    expect(fixture.componentInstance.viewport()).toBeNull();
    maps[0].emit('load');
    await fixture.whenStable();
    expect(maps[0].getBounds).not.toHaveBeenCalled();
    expect(fixture.componentInstance.viewport()).toEqual({ west:123.8,south:10.2,east:123.95,north:10.4 });
    fixture.componentRef.setInput('selectedPlace', { position:[123.9,10.3], label:'Parkmall', bounds: { west:123.89,south:10.29,east:123.91,north:10.31 } });
    await fixture.whenStable();
    expect(maps[0].data['valryde-selected-place'].features).toEqual([expect.objectContaining({properties:{label:'Parkmall'},geometry:{type:'Point',coordinates:[123.9,10.3]}})]);
    expect(maps[0].fitBounds).toHaveBeenCalledWith([[123.89,10.29],[123.91,10.31]],expect.objectContaining({duration:0}));
    expect(maps[0].data['valryde-adaptive-vehicles'].features).toEqual([]);
  });

  it('removes the MapLibre instance on destroy', async () => {
    const fixture = await render();
    fixture.destroy();
    expect(maps[0].removed).toBe(true);
  });

  it('reports gesture pans (for leaving follow mode) but not programmatic camera moves', async () => {
    const fixture = await render();
    maps[0].emit('load');
    const panned = vi.fn();
    fixture.componentInstance.userPanned.subscribe(panned);
    maps[0].emit('dragstart', {}); // easeTo/fitBounds: no originalEvent
    expect(panned).not.toHaveBeenCalled();
    maps[0].emit('dragstart', { originalEvent: new Event('touchstart') });
    expect(panned).toHaveBeenCalledOnce();
  });

  it('follow updates keep the current zoom', async () => {
    const fixture = await render();
    maps[0].emit('load');
    fixture.componentInstance.focus([123.9, 10.3], true);
    expect(maps[0].easeTo).toHaveBeenLastCalledWith(expect.not.objectContaining({ zoom: expect.anything() }));
    fixture.componentInstance.focus([123.9, 10.3]);
    expect(maps[0].easeTo).toHaveBeenLastCalledWith(expect.objectContaining({ zoom: 15 }));
  });

  it('offers a bounded optional pitch and returns to the default 2D camera', async () => {
    const fixture = await render();
    maps[0].emit('load');
    fixture.componentRef.setInput('perspective', true);
    await fixture.whenStable();
    expect(maps[0].easeTo).toHaveBeenLastCalledWith(expect.objectContaining({ pitch: 45, bearing: 0 }));

    fixture.componentRef.setInput('perspective', false);
    await fixture.whenStable();
    expect(maps[0].easeTo).toHaveBeenLastCalledWith(expect.objectContaining({ pitch: 0, bearing: 0 }));
  });

  it('stops camera work while hidden and resizes on tab re-entry', async () => {
    const fixture = await render();
    maps[0].emit('load');
    fixture.componentRef.setInput('active', false);
    await fixture.whenStable();
    expect(maps[0].stop).toHaveBeenCalledOnce();

    maps[0].resize.mockClear();
    fixture.componentRef.setInput('active', true);
    await fixture.whenStable();
    expect(maps[0].resize).toHaveBeenCalled();
  });

  it('fits without animation, so tab-transition resizes or paused frames cannot abandon the fit', async () => {
    const fixture = await render();
    maps[0].emit('load');
    fixture.componentRef.setInput('routeLine', line);
    await fixture.whenStable();
    expect(maps[0].fitBounds).toHaveBeenCalledOnce();
    expect(maps[0].fitBounds.mock.calls[0][1].duration).toBe(0);
  });

  it('re-measures the map before fitting, so a tab that just became visible fits correctly', async () => {
    const fixture = await render();
    maps[0].emit('load');
    maps[0].resize.mockClear();
    fixture.componentRef.setInput('routeLine', line);
    await fixture.whenStable();
    expect(maps[0].resize).toHaveBeenCalled();
    expect(maps[0].resize.mock.invocationCallOrder[0]).toBeLessThan(maps[0].fitBounds.mock.invocationCallOrder[0]);
  });
});
