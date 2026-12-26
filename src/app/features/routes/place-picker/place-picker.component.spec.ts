import { TestBed } from '@angular/core/testing';
import { APP_CONFIG } from '../../../core/app-config';
import { LocationService, LocationResult } from '../../map/location.service';
import { PlacePickerComponent } from './place-picker.component';
import type { LngLat } from '../../map/location.service';

describe('PlacePickerComponent', () => {
  const locate = vi.fn();
  function setup(road = true) {
    locate.mockReset();
    TestBed.configureTestingModule({
      providers: [{ provide: APP_CONFIG, useValue: { defaultCenter: [123.9, 10.3], mapStyleUrl: 'https://example.invalid/style.json' } }, { provide: LocationService, useValue: { locate } }],
    });
    const fixture = TestBed.createComponent(PlacePickerComponent);
    const picker = fixture.componentInstance;
    let center: LngLat = [123.9,10.3];
    const segment = {geometry:{type:'LineString',coordinates:[[123.899,10.3002],[123.901,10.3002]]},properties:{class:'minor',name:'E. Osmeña Street'},source:'osm'};
    const jumpTo = vi.fn(({center: point}:{center:LngLat}) => { center = point; });
    picker['map'] = {jumpTo,getCenter:()=>({lng:center[0],lat:center[1]}),getZoom:()=>16,
      getStyle:()=>({layers:[{id:'road',type:'line','source-layer':'transportation'}]}),project:()=>({x:0,y:0}),
      queryRenderedFeatures:()=>road?[segment]:[],querySourceFeatures:()=>[],triggerRepaint:vi.fn(),remove:vi.fn()} as unknown as NonNullable<typeof picker['map']>;
    picker.hasMap.set(true);
    return { fixture, picker, jumpTo };
  }

  it('fails closed when there is no mapped road', () => {
    const { picker } = setup(false);
    const output=vi.fn(); picker.confirmed.subscribe(output);
    expect(picker.canConfirm()).toBe(false);
    picker['settleRoad']();
    expect(picker.canConfirm()).toBe(false);
    picker.confirm();
    expect(output).not.toHaveBeenCalled();
  });

  it('snaps to a road before allowing confirmation and returns a human-readable label', () => {
    const { picker, jumpTo } = setup();
    picker['settleRoad']();
    expect(picker.canConfirm()).toBe(true);
    expect(jumpTo).toHaveBeenCalledWith({center:[123.9,10.3002]});
    const output = vi.fn(); picker.confirmed.subscribe(output);
    picker.confirm();
    expect(output).toHaveBeenCalledWith({place:{label:'E. Osmeña Street',position:[123.9,10.3002]},currentLocation:false});
  });

  it('previews a named search result and retains its name while snapping the access point', () => {
    const { picker } = setup();
    picker.preview({label:'Fixture Park',position:[123.9,10.3]});
    expect(picker.canConfirm()).toBe(false);
    picker['settleRoad']();
    const output = vi.fn(); picker.confirmed.subscribe(output);
    picker.confirm();
    expect(output).toHaveBeenCalledWith({place:{label:'Fixture Park',position:[123.9,10.3002]},currentLocation:false});
  });

  it('recenters on explicit GPS action, then confirms only a road point without storing GPS as history', async () => {
    const { picker } = setup();
    expect(locate).not.toHaveBeenCalled();
    locate.mockResolvedValue({ kind: 'located', position: [123.9, 10.3] });
    const confirmed = vi.fn(); picker.confirmed.subscribe(confirmed);
    await picker.recenterOnLocation();
    expect(picker.canConfirm()).toBe(false);
    picker['settleRoad']();
    picker.confirm();
    expect(confirmed).toHaveBeenCalledWith({place:{label:'E. Osmeña Street · Near your current location',position:[123.9,10.3002],currentLocation:true}, currentLocation:true});
  });

  it('keeps map selection available after location permission denial', async () => {
    const { picker } = setup();
    locate.mockResolvedValue({ kind: 'denied' });
    await picker.recenterOnLocation();
    expect(picker.locationError()).toContain('denied');
    picker['settleRoad']();
    expect(picker.canConfirm()).toBe(true);
  });

  it('ignores late location after previewing another place or leaving the picker', async () => {
    const { picker, fixture } = setup();
    let resolve!: (result: LocationResult) => void;
    locate.mockReturnValue(new Promise<LocationResult>(r => resolve = r));
    const pending = picker.recenterOnLocation();
    picker.preview({label:'Fixture Park',position:[123.9,10.3]});
    fixture.destroy();
    resolve({kind:'located',position:[123.95,10.4]});
    await pending;
    expect(picker['previewPoint']()?.label).toBe('Fixture Park');
    expect(picker.locating()).toBe(false);
  });
});
