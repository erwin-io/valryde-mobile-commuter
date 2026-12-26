import { TestBed } from '@angular/core/testing';
import { APP_CONFIG } from '../../../core/app-config';
import { LocationService, LocationResult } from '../../map/location.service';
import { PlacePickerComponent } from './place-picker.component';

describe('PlacePickerComponent', () => {
  const locate = vi.fn();
  function setup() {
    locate.mockReset();
    TestBed.configureTestingModule({
      providers: [{ provide: APP_CONFIG, useValue: { defaultCenter: [123.9, 10.3], mapStyleUrl: 'https://example.invalid/style.json' } }, { provide: LocationService, useValue: { locate } }],
    });
    const fixture = TestBed.createComponent(PlacePickerComponent);
    return { fixture, picker: fixture.componentInstance };
  }

  it('does not confirm an unknown default point without a usable map or manual entry', () => {
    const { picker } = setup();
    picker.latitude.set('10.3');
    picker.longitude.set('123.9');
    picker.mapError.set(true);
    expect(picker.canConfirm()).toBe(false);
    picker.editCoordinate('lat', '10.31');
    expect(picker.canConfirm()).toBe(true);
  });

  it('reconciles the displayed pin with manually entered coordinates before hiding them', () => {
    const { picker } = setup();
    const jumpTo = vi.fn();
    const getCenter = vi.fn(() => ({ lng: 123.912, lat: 10.312 }));
    picker['map'] = { jumpTo, getCenter, remove: vi.fn() } as unknown as NonNullable<typeof picker['map']>;
    picker.hasMap.set(true);
    picker.manualCoordinates.set(true);
    picker.editCoordinate('lat', '10.312');
    picker.editCoordinate('lng', '123.912');
    picker.toggleManualCoordinates();
    expect(jumpTo).toHaveBeenCalledWith({ center: [123.912, 10.312] });
    expect(picker.manualCoordinates()).toBe(false);
    expect(picker.position()).toEqual([123.912, 10.312]);
    const output = vi.fn();
    picker.confirmed.subscribe(output);
    picker.confirm();
    expect(output).toHaveBeenCalledWith({place:expect.objectContaining({position:[123.912, 10.312]}),currentLocation:false});
  });
  it('recenters on explicit GPS action, then confirms without storing the GPS as history', async () => {
    const { picker } = setup();
    expect(locate).not.toHaveBeenCalled();
    locate.mockResolvedValue({ kind: 'located', position: [123.912, 10.312] });
    const confirmed = vi.fn();
    picker.confirmed.subscribe(confirmed);
    await picker.recenterOnLocation();
    expect(picker.position()).toEqual([123.912, 10.312]);
    expect(picker.pinLabel()).toBe('Your current location');
    expect(confirmed).not.toHaveBeenCalled();
    picker.confirm();
    expect(confirmed).toHaveBeenCalledWith({place:{label:'Your current location',position:[123.912, 10.312]}, currentLocation:true});
  });

  it('keeps manual selection available after location permission denial', async () => {
    const { picker } = setup();
    locate.mockResolvedValue({ kind: 'denied' });
    await picker.recenterOnLocation();
    expect(picker.locationError()).toContain('denied');
  });

  it('ignores late location after manual editing or leaving the picker', async () => {
    const { picker, fixture } = setup();
    let resolve!: (result: LocationResult) => void;
    locate.mockReturnValue(new Promise<LocationResult>(r => resolve = r));
    const pending = picker.recenterOnLocation();
    picker.editCoordinate('lat', '10.31');
    fixture.destroy();
    resolve({kind:'located',position:[123.95,10.4]});
    await pending;
    expect(picker.latitude()).toBe('10.31');
    expect(picker.locating()).toBe(false);
  });

  it('does not mislabel a map-constrained GPS point or persist it as history', async () => {
    const { picker } = setup();
    locate.mockResolvedValue({kind:'located',position:[123.9,10.3]});
    const jumpTo = vi.fn();
    const getCenter = vi.fn(() => ({lng:123.901,lat:10.301}));
    picker['map'] = {jumpTo,getCenter,remove:vi.fn()} as unknown as NonNullable<typeof picker['map']>;
    picker.hasMap.set(true);
    await picker.recenterOnLocation();
    expect(picker.pinLabel()).toBe('Near your current location');
    const output = vi.fn();
    picker.confirmed.subscribe(output);
    picker.confirm();
    expect(output).toHaveBeenCalledWith({place:{label:'Near your current location',position:[123.901,10.301]},currentLocation:true});
  });

});
