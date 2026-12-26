import { isPhilippinePosition, pinPlace, selectedPlace, validViewport } from './place-selection';

describe('Place selection validation', () => {
  it('validates coordinate bounds and produces accurate explicit pin label', () => {
    expect(isPhilippinePosition([123.9,10.3])).toBe(true);
    expect(isPhilippinePosition([NaN,10.3])).toBe(false);
    expect(isPhilippinePosition([0,0])).toBe(false);
    expect(pinPlace([123.900005,10.3], 'E. Osmeña Street')).toEqual({label:'E. Osmeña Street', position:[123.900005,10.3]});
  });
  it('preserves valid provider viewport and attribution only', () => {
    const place = { id: 'p', name: 'Parkmall', label: 'Parkmall, Mandaue', lat: 10.33, lng:123.94, viewport: { kind:'place', bounds: [123.92,10.31,123.95,10.34] as [number,number,number,number] } };
    expect(selectedPlace(place,'OSM')).toMatchObject({ position:[123.94,10.33], viewport:place.viewport.bounds, attribution:'OSM' });
    expect(validViewport([123.95,10.31,123.92,10.34])).toBe(false);
    expect(selectedPlace({ ...place, viewport: { kind:'place', bounds:[0,0,1,1] } }).viewport).toBeUndefined();
  });
});
