import type { Map as MapLibreMap, MapGeoJSONFeature, GeoJSONFeature } from 'maplibre-gl';
import type { LngLat } from '../../map/location.service';

/** Small point-to-line projection; no routing service, network request, or road graph. */
export const ROAD_SNAP_LIMIT_M = 60;
const ROAD_CLASSES = new Set(['primary', 'secondary', 'tertiary', 'trunk', 'minor', 'street', 'street_limited', 'residential', 'unclassified', 'service', 'track', 'path', 'pedestrian', 'footway', 'cycleway', 'living_street', 'link']);
const WALK_CLASSES = new Set(['path', 'pedestrian', 'footway', 'cycleway']);
const EXCLUDED_ACCESS = new Set(['no', 'private', 'customers']);
interface Segment { point: LngLat; distance: number; bearing: number; }
export interface RoadPin { position: LngLat; label: string; distanceM: number; }
type RoadMap = Pick<MapLibreMap, 'getStyle' | 'getZoom' | 'project' | 'queryRenderedFeatures' | 'querySourceFeatures'>;

function closest(point: LngLat, feature: GeoJSONFeature): Segment | null {
  const geometry = feature.geometry;
  if (geometry.type !== 'LineString' && geometry.type !== 'MultiLineString') return null;
  const lines = geometry.type === 'LineString' ? [geometry.coordinates] : geometry.coordinates;
  const yScale = 111195, xScale = yScale * Math.cos(point[1] * Math.PI / 180);
  let result: Segment | null = null;
  for (const line of lines) {
    for (let i = 1; i < line.length; i++) {
      const a = line[i - 1], b = line[i];
      const ax = (a[0] - point[0]) * xScale, ay = (a[1] - point[1]) * yScale;
      const dx = (b[0] - a[0]) * xScale, dy = (b[1] - a[1]) * yScale;
      const length2 = dx * dx + dy * dy;
      if (!Number.isFinite(length2) || length2 === 0) continue;
      const t = Math.max(0, Math.min(1, -(ax * dx + ay * dy) / length2));
      const x = ax + t * dx, y = ay + t * dy, distance = Math.hypot(x, y);
      if (!result || distance < result.distance) result = { point: [point[0] + x / xScale, point[1] + y / yScale], distance, bearing: Math.atan2(dy, dx) };
    }
  }
  return result;
}

function name(feature: GeoJSONFeature): string {
  const props = feature.properties;
  for (const key of ['name_en', 'name', 'name:latin']) {
    const value = props[key];
    if (typeof value === 'string' && value.trim()) return value.trim().slice(0, 160);
  }
  return '';
}

export function nearestRoadPin(map: RoadMap, point: LngLat): RoadPin | null {
  // At overview zooms, minor roads may be omitted or heavily generalized.
  if (map.getZoom() < 14) return null;
  const layers = map.getStyle().layers ?? [];
  const sourceLayers = layers.filter(layer => layer.type === 'line' && layer['source-layer'] === 'transportation' && layer.layout?.visibility !== 'none');
  if (!sourceLayers.length) return null;
  const padLat = ROAD_SNAP_LIMIT_M / 111195;
  const padLng = padLat / Math.cos(point[1] * Math.PI / 180);
  const nw = map.project([point[0] - padLng, point[1] + padLat]);
  const se = map.project([point[0] + padLng, point[1] - padLat]);
  const features = map.queryRenderedFeatures([nw, se], { layers: sourceLayers.map(layer => layer.id) });
  let best: { feature: MapGeoJSONFeature; segment: Segment } | undefined;
  for (const feature of features) {
    const props = feature.properties;
    if (!ROAD_CLASSES.has(props['class']) || EXCLUDED_ACCESS.has(props['access']) || props['brunnel'] === 'tunnel' || EXCLUDED_ACCESS.has(props['foot'])) continue;
    const segment = closest(point, feature);
    if (!segment || segment.distance > ROAD_SNAP_LIMIT_M) continue;
    if (!best || segment.distance < best.segment.distance) best = { feature, segment };
  }
  if (!best) return null;
  const { feature, segment } = best;
  let label = name(feature);
  if (!label) {
    // OpenMapTiles stores road names separately. Read only already loaded vector tiles.
    // Class, geometry proximity and parallel direction prevent borrowing a crossing street's name.
    const names = map.querySourceFeatures(feature.source, { sourceLayer: 'transportation_name', filter: ['==', ['get', 'class'], feature.properties['class']] });
    let nearest = 3;
    for (const candidate of names) {
      const candidateName = name(candidate);
      if (!candidateName) continue;
      const match = closest(segment.point, candidate);
      if (match && match.distance < nearest && Math.abs(Math.cos(segment.bearing - match.bearing)) > 0.95) {
        label = candidateName;
        nearest = match.distance;
      }
    }
  }
  return { position: segment.point, label: label || (WALK_CLASSES.has(feature.properties['class']) ? 'Unnamed path' : 'Unnamed road'), distanceM: segment.distance };
}
