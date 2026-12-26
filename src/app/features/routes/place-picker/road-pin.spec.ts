import { nearestRoadPin } from './road-pin';
import type { LngLat } from '../../map/location.service';
import type { MapGeoJSONFeature } from 'maplibre-gl';
const point: LngLat = [123.9, 10.3];
function line(coords: number[][], properties: Record<string,string | undefined> = {class:'minor'}): MapGeoJSONFeature {
  return { geometry: {type:'LineString',coordinates:coords}, properties, source:'osm' } as MapGeoJSONFeature;
}
function map(roads: MapGeoJSONFeature[], names: MapGeoJSONFeature[] = [], zoom = 16) {
  return { getZoom: () => zoom, getStyle: () => ({ layers: [{id:'roads',type:'line','source-layer':'transportation'}, {id:'buildings',type:'fill','source-layer':'building'}]}),
    project: vi.fn().mockReturnValue({x:0,y:0}), queryRenderedFeatures:vi.fn().mockReturnValue(roads), querySourceFeatures:vi.fn().mockReturnValue(names) } as unknown as Parameters<typeof nearestRoadPin>[0];
}
describe('local road snap', () => {
  it('projects to the nearest road segment interior, not the next vertex, and resolves the road label', () => {
    const street = line([[123.899,10.3002],[123.901,10.3002]]);
    const crossing = line([[123.9,10.29],[123.9,10.31]], {class:'minor',name:'Cross Street'});
    const named = line([[123.899,10.3002],[123.901,10.3002]], {class:'minor',name:'E. Osmeña Street'});
    const result = nearestRoadPin(map([street],[crossing,named]),point);
    expect(result?.label).toBe('E. Osmeña Street');
    expect(result?.position[0]).toBeCloseTo(point[0],9);
    expect(result?.position[1]).toBeCloseTo(10.3002,9);
    expect(result?.distanceM).toBeCloseTo(22.239,1);
  });
  it('rejects distant segments, rail, ferry, private paths, and tunnels', () => {
    const roads = [line([[123.899,10.301],[123.901,10.301]]), ...[
      {class:'rail'}, {class:'ferry'}, {class:'path',access:'private'}, {class:'minor',brunnel:'tunnel'}, {class:'motorway'}
    ].map(props=>line([[123.899,10.3],[123.901,10.3]],props))];
    expect(nearestRoadPin(map(roads),point)).toBeNull();
  });
  it('accepts actual mapped paths but does not invent a name from a crossing road', () => {
    const path = line([[123.899,10.3],[123.901,10.3]],{class:'path'});
    const crossing = line([[123.9,10.29],[123.9,10.31]],{class:'path',name:'Crossing'});
    expect(nearestRoadPin(map([path],[crossing]),point)?.label).toBe('Unnamed path');
  });
  it('does not snap from a generalized low zoom or an empty tile set', () => {
    expect(nearestRoadPin(map([line([[123.899,10.3],[123.901,10.3]])],[],10),point)).toBeNull();
    expect(nearestRoadPin(map([]),point)).toBeNull();
  });
});
