import { TestBed } from '@angular/core/testing';
import { APP_CONFIG } from '../../../core/app-config';
import { PlacePickerComponent } from './place-picker.component';

describe('PlacePickerComponent', () => {
  function setup() {
    TestBed.configureTestingModule({
      providers: [{ provide: APP_CONFIG, useValue: { defaultCenter: [123.9, 10.3], mapStyleUrl: 'https://example.invalid/style.json' } }],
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
    expect(output).toHaveBeenCalledWith(expect.objectContaining({ position: [123.912, 10.312] }));
  });
});
